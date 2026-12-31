/**
 * @module history
 * Дерево ходов + навигация + рендер нотации в виде дерева ветвей.
 *
 * Модель: children[0] — магистраль (главная линия), children[1..] — вариации.
 * Узел хранит комментарии в двух фазах (commentsBefore / commentsAfter),
 * чтобы корректно воспроизводить PDN, где комментарий может стоять и до,
 * и после хода (PDN 3.0, §4.3: «Comments … may appear anywhere»).
 *
 * Рендер нотации рисует вариации блоками с отступом и цветной вертикальной
 * ветвью по глубине (узел-точка сверху, хвостик-окончание снизу) — структура
 * читается как дерево коммитов, а не как плоский текст со скобками.
 * Нумерация по стандарту: номер пары один раз перед ходом белых; «N...»
 * перед чёрным ходом только когда последовательность стартует с чёрного.
 */

import { initialState, makeMove, moveToString, getLegalMoves } from './rules.js';

import {visibleGrade} from './move-quality.js';

let NEXT_NID = 1;

/** Узел дерева ходов. */
export class HistoryNode {
  constructor(move, parent, state) {
    this.nid = NEXT_NID++;
    this.move = move;          // ход, ведущий в узел (null у корня)
    this.parent = parent;
    this.state = state;        // позиция ПОСЛЕ хода
    this.children = [];
    this.commentsBefore = [];  // комментарии перед ходом
    this.commentsAfter = [];   // комментарии после хода
    this.reviewGrade=null;    // engine annotation, not serialized to PDN
    this.annotation = '';      // характеристика хода (!, ?, !! и т.д.)
  }
}

export class GameHistory {
  constructor({ container, state = initialState() } = {}) {
    this.container = container;
    this.root = new HistoryNode(null, null, state);
    this.current = this.root;
    this._byNid = new Map([[this.root.nid, this.root]]);
    this.onChange = null;        // () => void — после любого изменения
    this.onEditComment = null;   // ({ node, phase, index }) => void

    this.container?.addEventListener('click', (e) => {
      const cm = e.target.closest('.move-comment');
      if (cm) { // клик по комментарию — переход к ходу + редактирование
        const node = this._byNid.get(Number(cm.dataset.nid));
        if (node) {
          this.goToNode(node);
          this.onEditComment?.({ node, phase: cm.dataset.phase, index: Number(cm.dataset.index) });
        }
        return;
      }
      const moveEl = e.target.closest('.move');
      if (!moveEl) return;
      const node = this._byNid.get(Number(moveEl.dataset.nid));
      if (node) this.goToNode(node);
    });
  }

  get currentState() { return this.current.state; }
  get lastMove()     { return this.current.move; }
  get canBack()      { return this.current.parent !== null; }
  get canForward()   { return this.current.children.length > 0; }
  get isEmpty()      { return this.root.children.length === 0; }

  /** Сброс дерева к новой корневой позиции. */
  reset(state) {
    this.root = new HistoryNode(null, null, state);
    this.current = this.root;
    this._byNid = new Map([[this.root.nid, this.root]]);
    this._notify();
  }

  /** Загрузка дерева из структуры парсера PDN (с комментариями). */
  loadFromTree(state, tree) {
    this.root = new HistoryNode(null, null, state);
    this._byNid = new Map([[this.root.nid, this.root]]);
    const graft = (rawNodes, parent) => {
      for (const raw of rawNodes) {
        const node = new HistoryNode(raw.move, parent, raw.state);
        node.commentsBefore = raw.commentsBefore ? raw.commentsBefore.slice() : [];
        node.commentsAfter = raw.commentsAfter ? raw.commentsAfter.slice() : [];
        node.annotation = raw.annotation || '';
        parent.children.push(node);
        this._byNid.set(node.nid, node);
        graft(raw.children, node);
      }
    };
    graft(tree, this.root);
    this.current = this.root;
    this._notify();
  }

  /** Добавляет ход от текущей позиции (переиспользует существующую ветвь). */
  addMove(move) {
    const key = moveToString(move);
    let child = this.current.children.find((c) => moveToString(c.move) === key);
    if (!child) {
      child = new HistoryNode(move, this.current, makeMove(this.current.state, move));
      this.current.children.push(child);
      this._byNid.set(child.nid, child);
    }
    this.current = child;
    this._notify();
    return child;
  }

  /** Validate the complete route before mutation. Review never extends the
   * recorded main line; explicit insertion from Analysis may extend a leaf. */
  addAnalysisLine(start,pv,{allowExtend=false,preserveRecordedTail=false,notify=true}={}) {
    if(!start||this._byNid.get(start.nid)!==start)throw new Error('Позиция больше не существует');
    const tokens=String(pv||'').trim().split(/\s+/).filter(Boolean);
    if(!tokens.length)throw new Error('Нет продолжения');
    const canon=m=>String(m).toLowerCase().replace(/[x×]/g,':');
    const same=(a,b)=>canon(moveToString(a))===canon(moveToString(b))&&a.captures.length===b.captures.length&&a.captures.every((sq,i)=>sq===b.captures[i]);
    let state=start.state,actual=start,firstDifferent=-1,extended=false,atLeaf=false,tailIndex=-1;
    const plan=[];
    for(let i=0;i<tokens.length;i++){
      const matches=getLegalMoves(state).filter(m=>canon(moveToString(m))===canon(tokens[i]));
      if(!matches.length||matches.some(m=>!same(m,matches[0])))throw new Error('Недопустимый или неоднозначный ход: '+tokens[i]);
      const move=matches[0];state=makeMove(state,move);plan.push({move,state});
      if(firstDifferent<0&&!atLeaf){
        if(!actual.children[0]){atLeaf=true;tailIndex=i;if(allowExtend){firstDifferent=i;extended=true;}}
        else if(same(actual.children[0].move,move))actual=actual.children[0];
        else firstDifferent=i;
      }
    }
    // PDN variations begin before a recorded move. If the refutation shares
    // the recorded tail and continues past it, duplicate that last move as a
    // sibling RAV. The original mainline ends at precisely the same move.
    if(firstDifferent<0&&preserveRecordedTail&&tailIndex>=0&&actual.parent){
      const parent=actual.parent;
      let alt=parent.children.slice(1).find(x=>same(x.move,actual.move));
      let changed=false;
      if(!alt){
        alt=new HistoryNode(actual.move,parent,actual.state);
        alt.commentsBefore=['Аналитическое продолжение'];
        parent.children.push(alt);this._byNid.set(alt.nid,alt);changed=true;
      }
      let node=alt;
      for(const step of plan.slice(tailIndex)){
        let child=node.children.find(x=>same(x.move,step.move));
        if(!child){child=new HistoryNode(step.move,node,step.state);node.children.push(child);this._byNid.set(child.nid,child);changed=true;}
        node=child;
      }
      if(notify){this.current=alt;this._notify();}
      return {node:alt,changed,alternative:true,extended:false,analysisTail:true};
    }
    if(firstDifferent<0)return {node:start,changed:false,alternative:false,extended:false};
    let node=start,first=null,changed=false;
    for(let i=0;i<plan.length;i++){
      const {move,state}=plan[i];
      let child=node.children.find(x=>same(x.move,move));
      if(!child){child=new HistoryNode(move,node,state);node.children.push(child);this._byNid.set(child.nid,child);changed=true;}
      node=child;if(i===firstDifferent)first=node;
    }
    if(notify){this.current=first;this._notify();}
    return {node:first,changed,alternative:!extended,extended};
  }

  back()    { if (this.canBack)    { this.current = this.current.parent;      this._notify(); } }
  forward() { if (this.canForward) { this.current = this.current.children[0]; this._notify(); } }
  toStart() { if (this.current !== this.root) { this.current = this.root; this._notify(); } }
  toEnd() {
    let node = this.current;
    while (node.children.length) node = node.children[0];
    if (node !== this.current) { this.current = node; this._notify(); }
  }
  goToNode(node) { if (node && node !== this.current) { this.current = node; this._notify(); } }

  /** Число узлов в поддереве, включая сам узел. */
  subtreeSize(node) {
    let n = 1;
    for (const c of node.children) n += this.subtreeSize(c);
    return n;
  }

  /**
   * Удаляет текущий узел вместе со всем поддеревом (ход + всё после него
   * в его ветке, включая вложенные вариации). Текущей становится родительская
   * позиция (позиция до удалённого хода). Корень не удаляется.
   * @returns {boolean} true при успехе
   */
  deleteCurrent() {
    const node = this.current;
    if (!node || !node.parent) return false;
    const parent = node.parent;
    const i = parent.children.indexOf(node);
    if (i === -1) return false;
    parent.children.splice(i, 1);
    const purge = (n) => { this._byNid.delete(n.nid); n.children.forEach(purge); };
    purge(node);
    this.current = parent;
    this._notify();
    return true;
  }
  
  _notify() {
    this.render();
    this.onChange?.({ node: this.current, state: this.current.state, lastMove: this.current.move });
  }

  /** Перерисовывает контейнер нотации и прокручивает к активному ходу. */
  render() {
    if (!this.container) return;
    const frag = document.createDocumentFragment();
    if (this.root.children.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'empty';
      empty.textContent = 'Ходов пока нет — сыграйте на доске или загрузите PDN.';
      frag.appendChild(empty);
    } else {
      this._renderContinuation(this.root, this.root.state.plies, frag, 0, true);
    }
    this.container.replaceChildren(frag);
    const active = this.container.querySelector(`.move[data-nid="${this.current.nid}"]`);
    if (active) {
      active.classList.add('active');
      // прокручиваем ТОЛЬКО список (никогда не window — иначе страница уезжает)
      const cRect = this.container.getBoundingClientRect();
      const aRect = active.getBoundingClientRect();
      if (aRect.top < cRect.top) this.container.scrollTo({ top: this.container.scrollTop + (aRect.top - cRect.top) - 10, behavior: 'smooth' });
      else if (aRect.bottom > cRect.bottom) this.container.scrollTo({ top: this.container.scrollTop + (aRect.bottom - cRect.bottom) + 10, behavior: 'smooth' });
    }
  }

  _numberText(ply) { const n = Math.floor(ply / 2) + 1; return ply % 2 === 0 ? `${n}.` : `${n}...`; }
  _numSpan(ply) { const s = document.createElement('span'); s.className = 'move-num'; s.textContent = this._numberText(ply); return s; }
  _moveSpan(node) {
    const s = document.createElement('span');
    s.className = 'move' + (node.move.isCapture ? ' capture-move' : '');
    s.dataset.nid = node.nid;
    const ann = node.annotation || '';
    s.textContent = moveToString(node.move);
    if(ann){const i=document.createElement('i');i.className='mv-ann';i.textContent=ann;s.appendChild(i);}
    const grade=visibleGrade(node.reviewGrade);
    if(grade&&grade.category!=='event')s.dataset.quality=grade.category;
    s.title=grade?grade.label+' · Перейти к позиции после хода':'Перейти к позиции после этого хода';
    return s;
  }

  updateReviewGrade(node,grade){
    if(!node||node.reviewGrade===grade)return;
    node.reviewGrade=grade;
    const el=this.container?.querySelector('.move[data-nid="'+node.nid+'"]');if(!el)return;
    const shown=visibleGrade(grade);
    if(shown&&shown.category!=='event')el.dataset.quality=shown.category;else delete el.dataset.quality;
    el.title=shown?shown.label+' · Перейти к позиции после хода':'Перейти к позиции после этого хода';
  }

  _commentSpan(text, node, phase, index) {
    const s = document.createElement('span');
    s.className = 'move-comment';
    s.dataset.nid = node.nid; s.dataset.phase = phase; s.dataset.index = index;
    s.textContent = '{' + text + '}';
    s.title = 'Редактировать комментарий';
    return s;
  }
  _renderComments(node, phase, out) {
    const arr = node[phase] || [];
    for (let i = 0; i < arr.length; i++) out.appendChild(this._commentSpan(arr[i], node, phase, i));
  }
  /** Нужен ли номер: белым всегда; чёрным — только если это первый ход последовательности. */
  _needsNumber(ply, isFirst) { return ply % 2 === 0 || isFirst; }

  _renderContinuation(parent, ply, out, depth, startsLine) {
    if (parent.children.length === 0) return;
    const main = parent.children[0];
    const hasVars = parent.children.length > 1;
    // ход, от которого начинается ветка, — всегда с начала строки
    if (hasVars && !startsLine) out.appendChild(document.createElement('br'));
    this._renderComments(main, 'commentsBefore', out);
    if (this._needsNumber(ply, startsLine)) out.appendChild(this._numSpan(ply));
    out.appendChild(this._moveSpan(main));
    this._renderComments(main, 'commentsAfter', out);
    for (let i = 1; i < parent.children.length; i++) {
      const block = document.createElement('span');
      block.className = 'var-block';
      block.dataset.depth = Math.min(depth + 1, 4);
      this._renderFrom(parent.children[i], ply, block, depth + 1);
      out.appendChild(block);
    }
    // после блоков веток магистраль продолжается с новой строки
    this._renderContinuation(main, ply + 1, out, depth, hasVars);
  }
  _renderFrom(node, ply, out, depth) {
    this._renderComments(node, 'commentsBefore', out);
    out.appendChild(this._numSpan(ply));   // первый ход ветки всегда с номером (N. / N...)
    out.appendChild(this._moveSpan(node));
    this._renderComments(node, 'commentsAfter', out);
    this._renderContinuation(node, ply + 1, out, depth, false);
  }
}
/**
 * @module board
 * Отрисовка доски и ввод (клик + drag). Правил здесь НЕТ — модуль только
 * показывает переданное состояние и эмитит намерения пользователя наружу.
 *
 * События:
 *   'squareclick' → { sq }   клик по клетке (sq — индекс 0..63)
 *   'dragdrop'    → { from, to } перетаскивание фигуры
 *
 * Координаты и порядок клеток учитывают переворот (flipped): отображаемый
 * индекс d маппится в логический sq через {@link _displayToSq}.
 */

import { WHITE, colorOf, isKingPiece, isDarkSquare, squareName } from './rules.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS_DESC = ['8', '7', '6', '5', '4', '3', '2', '1'];

export class BoardUI {
  /**
   * @param {Object} opts
   * @param {HTMLElement} opts.boardEl контейнер .board
   * @param {HTMLElement} opts.frameEl рамка (для анимации переворота)
   * @param {Object} opts.coords четыре контейнера координат
   */
  constructor({ boardEl, frameEl, coords }) {
    this.boardEl = boardEl;
    this.frameEl = frameEl;
    this.coordEls = coords;
    this.flipped = false;
    this.setupMode = false;
    this.interactive = true;
    this.squares = [];
    this.lastState = null;
    this.lastView = {};
    this._listeners = {};
    this._pending = null;
    this._buildSquares();
    this._renderCoords();
    this._bindPointer();
  }

  /** Подписка на событие. */
  on(event, callback) { (this._listeners[event] ??= []).push(callback); return this; }
  _emit(event, payload) { for (const cb of this._listeners[event] ?? []) cb(payload); }

  /** Создаёт 64 DOM-клеток один раз. */
  _buildSquares() {
    const frag = document.createDocumentFragment();
    for (let d = 0; d < 64; d++) {
      const el = document.createElement('div');
      el.className = 'square';
      el.setAttribute('role', 'gridcell');
      frag.appendChild(el);
      this.squares.push(el);
    }
    this.boardEl.appendChild(frag);
  }

  /** Перерисовывает подписи координат с учётом переворота. */
  _renderCoords() {
    const files = this.flipped ? [...FILES].reverse() : FILES;
    const ranks = this.flipped ? [...RANKS_DESC].reverse() : RANKS_DESC;
    const fill = (container, values) => {
      container.replaceChildren();
      for (const v of values) {
        const s = document.createElement('span');
        s.textContent = v;
        container.appendChild(s);
      }
    };
    fill(this.coordEls.top, files);
    fill(this.coordEls.bottom, files);
    fill(this.coordEls.left, ranks);
    fill(this.coordEls.right, ranks);
  }

  /** Отображаемый индекс d → логический индекс клетки. */
  _displayToSq(d) {
    const row = d >> 3, col = d & 7;
    const base = 56 - 8 * row + col;
    return this.flipped ? 63 - base : base;
  }

  /** Устанавливает ориентацию мгновенно, без анимации. */
setFlipped(flipped) {
  if (this.flipped === flipped) return;
  this.flipped = flipped;
  this._renderCoords();
  if (this.lastState) this.render(this.lastState, this.lastView);
}
toggleFlip() { this.setFlipped(!this.flipped); }

  /** В расстановке можно рисовать фигуры и перемещать существующие. */
  setSetupMode(on) { this.setupMode = on; this.boardEl.classList.toggle('setup-mode', on); }
  setInteractive(on) { this.interactive = on; }
  cancelGesture() { this._cancelGesture(); }

  /**
   * Полная перерисовка по состоянию и «виду» (подсветки).
   * @param {{board:Array, turn:string}} state
   * @param {Object} view { lastMove, selected, hints, movable }
   */
  render(state, view = {}) {
    this.lastState = state;
    this.lastView = view;
    const { lastMove = null, selected = null, hints = null, movable = null } = view;
    const hintMap = new Map();
    if (hints) for (const h of hints) hintMap.set(h.to, Boolean(h.isCapture));

    for (let d = 0; d < 64; d++) {
      const el = this.squares[d];
      const sq = this._displayToSq(d);
      el.dataset.sq = sq;
      el.setAttribute('aria-label', squareName(sq));
      el.classList.toggle('sq-dark', isDarkSquare(sq));
      el.classList.toggle('sq-light', !isDarkSquare(sq));
      el.classList.remove('selected', 'last-from', 'last-to', 'hint-move', 'hint-capture', 'movable');

      const piece = state.board[sq];
      let pieceEl = el.querySelector('.piece');
      if (piece) {
        if (!pieceEl) { pieceEl = document.createElement('div'); el.appendChild(pieceEl); }
        const cls = 'piece ' + (colorOf(piece) === WHITE ? 'white' : 'black') + (isKingPiece(piece) ? ' king' : '');
        if (pieceEl.className !== cls && !pieceEl.classList.contains('drag-piece')) pieceEl.className = cls;
      } else if (pieceEl) {
        pieceEl.remove();
      }

      if (selected === sq) el.classList.add('selected');
      if (lastMove) {
        if (sq === lastMove.from) el.classList.add('last-from');
        if (sq === lastMove.to) el.classList.add('last-to');
      }
      if (hintMap.has(sq)) el.classList.add(hintMap.get(sq) ? 'hint-capture' : 'hint-move');
      if (movable?.has(sq)) el.classList.add('movable');
    }
  }

  _bindPointer() {
    // WebView touch input uses one event family only. touchend's changedTouches
    // is the actual lifted finger even if no final pointermove was delivered.
    this.boardEl.addEventListener('touchstart',e=>{
      e.preventDefault();
      if(e.touches.length!==1){this._cancelGesture();return;}
      const t=e.changedTouches[0];
      this._begin(t.clientX,t.clientY,t.identifier,'touch',t.target);
    },{passive:false});
    window.addEventListener('touchmove',e=>{
      const p=this._pending;if(p?.kind!=='touch')return;
      e.preventDefault();
      if(e.touches.length!==1){this._cancelGesture();return;}
      const t=Array.from(e.changedTouches).find(t=>t.identifier===p.id);
      if(t)this._move(t.clientX,t.clientY);
    },{passive:false});
    window.addEventListener('touchend',e=>{
      const p=this._pending;if(p?.kind!=='touch')return;
      e.preventDefault();
      const t=Array.from(e.changedTouches).find(t=>t.identifier===p.id);
      if(t)this._finish(t.clientX,t.clientY);
    },{passive:false});
    window.addEventListener('touchcancel',e=>{
      if(this._pending?.kind==='touch')this._cancelGesture();
    });
    this.boardEl.addEventListener('pointerdown',e=>{
      if(e.pointerType==='touch'||e.isPrimary===false||e.button!==0)return;
      if(this._begin(e.clientX,e.clientY,e.pointerId,'pointer',e.target)){
        e.preventDefault();try{this.boardEl.setPointerCapture(e.pointerId);}catch{}
      }
    });
    window.addEventListener('pointermove',e=>{
      const p=this._pending;if(p?.kind==='pointer'&&p.id===e.pointerId){e.preventDefault();this._move(e.clientX,e.clientY);}
    },{passive:false});
    window.addEventListener('pointerup',e=>{
      const p=this._pending;if(p?.kind==='pointer'&&p.id===e.pointerId)this._finish(e.clientX,e.clientY);
    });
    window.addEventListener('pointercancel',e=>{const p=this._pending;if(p?.kind==='pointer'&&p.id===e.pointerId)this._cancelGesture();});
    this.boardEl.addEventListener('lostpointercapture',e=>{const p=this._pending;if(p?.kind==='pointer'&&p.id===e.pointerId&&e.target===this.boardEl)this._cancelGesture();});
    // Ignore synthesized context menus and clear gestures when the app is hidden.
    this.boardEl.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('blur',()=>this._cancelGesture());
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this._cancelGesture();});
  }

  _begin(x,y,id,kind,target) {
    if(this._pending)return false;
    const squareEl=target?.closest?.('.square');
    if(!squareEl||!this.boardEl.contains(squareEl))return false;
    const sq=Number(squareEl.dataset.sq),pieceEl=squareEl.querySelector('.piece');
    const canDrag=this.interactive&&!!pieceEl&&(this.setupMode||squareEl.classList.contains('movable'));
    const r=squareEl.getBoundingClientRect();
    this._pending={id,kind,sq,pieceEl,canDrag,x0:x,y0:y,cx:r.x+r.width/2,cy:r.y+r.height/2,cell:r.width,quietMan:!this.setupMode&&!!this.lastView.quietMen?.has(sq),started:performance.now(),firstMotion:null,last:null,dragging:false};
    return true;
  }

  _move(x,y) {
    const p=this._pending;if(!p?.canDrag)return;
    const dx=x-p.x0,dy=y-p.y0;
    if(!p.dragging){
      if(Math.hypot(dx,dy)<3)return;
      p.dragging=true;p.firstMotion=performance.now();
      // Move the original piece at its original size, without an elevated
      // overlay or clone. No shadow, zoom or transition is added.
      p.pieceEl.classList.add('drag-piece');
      document.body.classList.add('is-dragging');
    }
    p.last={dx,dy,at:performance.now()};
    // On a quiet man move a fast overshoot must not make the piece fly
    // beyond its adjacent landing. Keep the visual translation within one
    // square; retain the unmodified finger coordinates for resolving intent.
    const clamp=v=>p.quietMan?Math.max(-p.cell,Math.min(p.cell,v)):v;
    p.pieceEl.style.transform=`translate3d(${clamp(dx)}px,${clamp(dy)}px,0)`;

  }

  _sqAt(x,y){
    // Hit-test the fixed cells, not the translated piece that is under the finger.
    for(const el of this.squares){
      const r=el.getBoundingClientRect();
      if(x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom)return Number(el.dataset.sq);
    }
    return null;
  }

  _finish(x,y) {
    const p=this._pending;if(!p)return;
    this._pending=null;
    const dx=x-p.x0,dy=y-p.y0,distance=Math.hypot(dx,dy);
    this._teardownDrag(p);
    if(p.dragging||(p.canDrag&&distance>=3)){
      const now=performance.now(),to=this._sqAt(p.cx+dx,p.cy+dy);
      const last=p.last?{dx:p.last.dx,dy:p.last.dy,to:this._sqAt(p.cx+p.last.dx,p.cy+p.last.dy),age:now-p.last.at}:null;
      this._emit('dragdrop',{from:p.sq,to,dx,dy,cell:p.cell,flipped:this.flipped,last,fast:p.kind==='touch'&&now-(p.firstMotion??p.started)<=500});
    }else if(distance<6)this._emit('squareclick',{sq:p.sq});
  }

  _teardownDrag(p) {
    document.body.classList.remove('is-dragging');
    p.pieceEl?.classList.remove('drag-piece');
    if(p.dragging&&p.pieceEl)p.pieceEl.style.removeProperty('transform');
  }
  _cancelGesture(){if(this._pending){const p=this._pending;this._pending=null;this._teardownDrag(p);}}
}

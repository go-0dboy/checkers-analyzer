/**
 * @module pdn
 * Разбор и генерация PDN 3.0 (стандарт Wieger Wesselink, rel. 3.0).
 *
 * Принцип «чтение либерально, запись строго» (стандарт, §1.2):
 *   • при ЗАПИСИ соблюдаем grammar §4.1 + restrictions §4.2;
 *   • при ЧТЕНИИ используем reading grammar §4.4 (разделитель взятия [x:],
 *     многоточия, лидирующие нули) и терпим распространённые вольности,
 *     включая НЕДОПУСТИМЫЕ ходы в OCR-файлах: такой ход пропускается
 *     (сбор в `skipped`), а разбор продолжается, чтобы одна опечатка не
 *     обрушивала загрузку всего дебютного дерева.
 *
 * База вариации определяется по номеру/цвету её первого хода через стек
 * магистрали (см. {@link chooseVariationBase}): это корректно обрабатывает
 * как стандартные вариации-альтернативы последнего хода, так и книжные
 * вариации-альтернативы «хода с тем же номером» от текущей позиции.
 *
 * Соответствие стандарту:
 *   §3 теги; §4.1/§4.2 grammar/restrictions; §4.3 комментарии {…} и вложенные
 *   вариации; §4.4 reading grammar (CAPTURESEPARATOR [x:], ELLIPSES);
 *   §10 FEN (терпим завершающую точку и слитный цвет секции);
 *   §11 GameType → ResultType + capture separator (25/41 → ':').
 */

import {
  WHITE, BLACK,
  initialState, makeMove, findMoves, nameToIdx, pdnSquareToIdx, encode,
  moveToString, stateToFEN, fenToState, getGameStatus, sepForGameType, setCaptureSep,
} from './rules.js';
import {splitPDNGames} from './pdn-stream.js';

// Токены: комментарий целиком; номер хода сохраняет value.
const TOKEN_RE = /\{[^}]*\}|;[^\n]*|%[^\n]*|\$\d+|\(|\)|1\/2-1\/2|\d{1,2}(?:[x:×–—−-]\d{1,2})+|\*|\d+(?:\.+|…)|(?:!!|\?\?|!\?|\?!|[!?])|[a-h][1-8](?:[x:×–—−-][a-h][1-8])+/gi;
const RESULT_RE = /^(1-0|0-1|1\/2-1\/2|0-0|2-0|0-2|1-1|\*)$/;

function tokenize(text) {
  const tokens = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const gap = text.slice(last, m.index);
    if (gap.trim()) throw new Error(`Непонятный фрагмент в тексте партии: «${gap.trim().slice(0, 24)}…»`);
    last = m.index + m[0].length;
    const source = m[0];
    const raw = source.replace(/[–—−]/g,'-').replace(/…/g,'...');
    if (source[0] === '{') tokens.push({ type: 'comment', value: source.slice(1, -1) });
    else if (source[0] === ';') tokens.push({type:'comment',value:source.slice(1).trim()});
    else if (source[0] === '%') continue;
    else if (source[0] === '$') {const glyph=['','!','?','!!','??','!?','?!'][Number(source.slice(1))];if(glyph)tokens.push({type:'annotation',value:glyph});else tokens.push({type:'annotation',value:source});}
    else if (raw === '(') tokens.push({ type: 'open' });
    else if (raw === ')') tokens.push({ type: 'close' });
    else if (RESULT_RE.test(raw)) tokens.push({ type: 'result', value: raw });
    else if (/^\d+\.+$/.test(raw)) tokens.push({ type: 'number', value: raw });
    else if (/^[!?]/.test(raw)) tokens.push({ type: 'annotation', value: raw });
    else tokens.push({ type: 'move', raw, squares: raw.toLowerCase().split(/[x:×-]/) });
  }
  if (text.slice(last).trim()) throw new Error(`Непонятный фрагмент в конце текста: «${text.slice(last).trim().slice(0, 24)}…»`);
  return tokens;
}

function resolveMove(state, names, raw, strict=false) {
  const path=names.map(n=>/^\d+$/.test(n)?pdnSquareToIdx(n):nameToIdx(n));
  const bad = names.find((_, k) => path[k] < 0);
  if (bad) throw new Error(`Неизвестная клетка «${bad}» в ходе «${raw}»`);
  const from = path[0], to = path[path.length - 1];
  const candidates = findMoves(state, from, to).filter(m=>!strict||m.isCapture===/[x:×]/i.test(raw));
  if (candidates.length === 0) throw new Error(`Ход «${raw}» недопустим в этой позиции`);
  let matches=candidates;
  if(path.length>2){
    const full=candidates.filter(m=>m.path.length===path.length&&m.path.every((s,k)=>s===path[k]));
    matches=full.length?full:candidates.filter(m=>{let k=0;for(const s of m.path)if(s===path[k])k++;return k===path.length;});
    if(!matches.length)throw new Error(`Маршрут «${raw}» недопустим`);
  }
  // Shortened captures may omit landings but must not invent a different
  // resulting position; equivalent paths with the same packed move are safe.
  const outcomes=new Set(matches.map(m=>{const e=encode(state,m);return e.lo+':'+e.hi;}));
  if(outcomes.size>1)throw new Error(`Неоднозначное взятие «${raw}»`);
  return matches[0];
}

function peekFirstMove(tokens, start) {
  let num = null, color = null;
  for (let j = start; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.type === 'number') {
      const m = /^(\d+)/.exec(t.value);
      num = m ? parseInt(m[1], 10) : null;
      color = t.value.includes('...') ? BLACK : WHITE;
      continue;
    }
    if (t.type === 'comment') continue;
    if (t.type === 'move') return { num, color, squares: t.squares, raw: t.raw };
    return { num: null, color: null, squares: null, raw: null };
  }
  return { num: null, color: null, squares: null, raw: null };
}

function skipVariation(tokens, pos) {
  let depth = 1; pos.i++;
  while (pos.i < tokens.length && depth > 0) {
    if (tokens[pos.i].type === 'open') depth++;
    else if (tokens[pos.i].type === 'close') depth--;
    pos.i++;
  }
}

function chooseVariationBase(tokens, start, cur, lastNode, lastHome, container, lineNodes) {
  const peek = peekFirstMove(tokens, start);
  if (peek.num !== null && peek.color !== null) {
    const target = peek.color === WHITE ? 2 * (peek.num - 1) : 2 * peek.num - 1;
    for (const node of lineNodes) {
      if (node.state.plies === target) return { base: node.state, cont: node.children };
    }
    if (lastNode && cur.plies === target) return { base: cur, cont: lastNode.children };
  }
  const cand = lastNode
    ? [[cur, lastNode.children], [lastNode.before, lastHome]]
    : [[cur, container]];
  if (peek.color !== null) cand.sort((a, b) => (a[0].turn === peek.color ? 0 : 1) - (b[0].turn === peek.color ? 0 : 1));
  if (peek.squares) {
    for (const [b, vc] of cand) {
      try { resolveMove(b, peek.squares, peek.raw); return { base: b, cont: vc }; } catch { /* next */ }
    }
  }
  return { base: cand[0][0], cont: cand[0][1] };
}

function parseSequence(tokens, pos, state, container, depth, skipped, lineNodes,strict=false,warnings=[]) {
  if(depth>100)throw Error('Слишком глубокая вложенность вариантов');
  let cur = state, lastNode = null, lastHome = container, result = null, pendingBefore = [], numbered = false;
  while (pos.i < tokens.length) {
    const t = tokens[pos.i];
    switch (t.type) {
      case 'number': if(result!==null&&strict)throw Error('Ходы после результата');numbered=true;pos.i++;break;
      case 'result': if(result!==null){if(strict)throw Error('Повторный результат партии');warnings.push('Повторный результат партии');}result=t.value;pos.i++;break;
      case 'close':
        if (depth === 0) throw new Error('Лишняя закрывающая скобка «)» в тексте партии');
        return { state: cur, result };
      case 'comment':
        if (lastNode && !numbered) lastNode.commentsAfter.push(t.value);
        else pendingBefore.push(t.value);
        pos.i++;
        break;
      case 'annotation':
        if (lastNode) lastNode.annotation = (lastNode.annotation||'') + t.value;
          pos.i++;
        break;
      case 'open': {
        if(result!==null&&strict)throw Error('Вариант после результата');
        if (!lastNode) { if(strict)throw Error('Вариация без предшествующего хода');skipped.push({ raw: '(вариация без хода)', depth }); skipVariation(tokens, pos); break; }
        const { base, cont } = chooseVariationBase(tokens, pos.i + 1, cur, lastNode, lastHome, container, lineNodes);
        pos.i++;
        const sub = parseSequence(tokens, pos, base, cont, depth + 1, skipped, [],strict,warnings);
        if (tokens[pos.i]?.type !== 'close') throw new Error('Вариация не закрыта скобкой «)»');
        pos.i++;
        // A variation result is not the main-line game result.
        break;
      }
      case 'move': {
        if(result!==null){if(strict)throw Error('Ход после результата: '+t.raw);warnings.push('Ход после результата: '+t.raw);}
        let move;
        try { move = resolveMove(cur, t.squares, t.raw,strict); }
        catch(e) {if(strict)throw Error('Ход '+(Math.floor((cur.plies||0)/2)+1)+(cur.turn===WHITE?'. ':'... ')+e.message);skipped.push({raw:t.raw,depth});pos.i++;continue;}
        const next = makeMove(cur, move);
        const node = { move, state: next, before: cur, children: [], commentsBefore: pendingBefore, commentsAfter: [] };
        pendingBefore = []; numbered=false;
        const home = lastNode ? lastNode.children : container;
        home.push(node);
        lineNodes.push(node);
        lastHome = home; lastNode = node; cur = next; pos.i++;
        break;
      }
    }
  }
  return { state: cur, result };
}

export function parsePDN(text,{strict=false}={}) {
  if (!text || !text.trim()) throw new Error('Пустой текст PDN');
  const headers = {};
  // Tags are header records, not arbitrary bracketed text inside annotations.
  // The sticky matcher preserves comments (including tag-looking text).
  const tagRe = /(?:\s|%[^\n]*\n)*\[\s*([A-Za-z]\w*)\s+"((?:\\.|[^"\\])*)"\s*\]/y;
  let m,offset=0;
  text=String(text).replace(/\r\n?/g,'\n').replace(/^\s*\uFEFF/,'').trimStart();
  while((m=tagRe.exec(text))){headers[m[1]]=m[2].replace(/\\([\\"])/g,'$1');offset=tagRe.lastIndex;}
  const moveText=text.slice(offset);
  const tokens = tokenize(moveText);
  if(headers.GameType&&!/^25(?:,|$)/.test(headers.GameType))throw Error('Поддерживаются только русские шашки (GameType 25)');
  if(headers.Result&&!RESULT_RE.test(headers.Result))throw Error('Некорректный тег Result');

  let rootState;
  if (headers.FEN) {
    try { rootState = fenToState(headers.FEN); }
    catch (e) { throw new Error(`Некорректный тег [FEN]: ${e.message}`); }
  } else {
    rootState = initialState();
  }

  const tree = [];
  const skipped = [];
  const pos = { i: 0 };
  const warnings=[];
  const parsed = parseSequence(tokens,pos,rootState,tree,0,skipped,[],strict,warnings);
  if(headers.Result&&parsed.result&&headers.Result!==parsed.result){
    const canonical=r=>r==='2-0'?'1-0':r==='0-2'?'0-1':r==='1-1'?'1/2-1/2':r;
    if(canonical(headers.Result)!==canonical(parsed.result)){if(strict)throw Error('Результат в теге и записи партии не совпадает');warnings.push('Результат в теге и записи не совпадает');}
  }
  if (tree.length === 0 && Object.keys(headers).length === 0) throw new Error('В тексте не найдено ни тегов, ни ходов');
  return { headers, result: parsed.result ?? headers.Result ?? null, rootState, tree, skipped,warnings };
}

/**
 * Разбивает текст на партии ПОСТРОЧНО: новая партия начинается только когда
 * встречена строка-тег ПОСЛЕ того, как уже были ходы. Устойчиво к пустым
 * строкам между тегами и ходами одной партии и к партиям без пустых строк.
 */
export function parsePDNBatch(text) {
  if (!text || !text.trim()) throw new Error('Пустой текст PDN');
  const chunks=splitPDNGames(text);
  const games = [];
  for (const chunk of chunks) {
    try {
      const parsed = parsePDN(chunk,{strict:true});
      if(parsed.headers.XRecovered){games.push({error:'Восстановленная запись не включается в статистику',chunk});continue;}
      if (!parsed.tree.length) { games.push({ error: 'Партия без ходов', chunk }); continue; }

      let hasComments = false;
      const cc = (n) => { if (n.commentsBefore?.length || n.commentsAfter?.length) hasComments = true; n.children?.forEach(cc); };
      parsed.tree.forEach(cc);
      if (hasComments) { games.push({ error: 'Партия содержит комментарии', chunk }); continue; }

      let hasVariations = parsed.tree.length>1;
      const cv = (n) => { if (n.children.length > 1) hasVariations = true; n.children.forEach(cv); };
      parsed.tree.forEach(cv);
      if (hasVariations) { games.push({ error: 'Партия содержит ветвления', chunk }); continue; }

      if (parsed.skipped && parsed.skipped.length > 0) {
        games.push({ error: `Партия содержит недопустимые ходы: ${parsed.skipped.map((s) => s.raw).join(', ')}`, chunk });
        continue;
      }
      if (!parsed.result || parsed.result === '*') { games.push({ error: 'Партия без результата', chunk }); continue; }
      games.push(parsed);
    } catch (e) {
      games.push({ error: e.message, chunk });
    }
  }
  if (!games.length) throw new Error('В тексте не найдено ни одной партии');
  return games;
}

const pad2 = (n) => String(n).padStart(2, '0');
export function formatDate(date = new Date()) {
  return `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
}

export function detectResult(history) {
  let node = history.root;
  while (node.children.length) node = node.children[0];
  const status = getGameStatus(node.state);
  if (!status.over) return '*';
  if (status.winner === WHITE) return '1-0';
  if (status.winner === BLACK) return '0-1';
  return '1/2-1/2';
}

const safeComment = (s) => String(s).replace(/[{}]/g, '').trim();

export function generatePDN(history, headers = {}) {
  const root = history.root;
  const result = headers.Result ?? detectResult(history);
  const merged = { Event: '?', Site: '?', Date: formatDate(), Round: '?', White: '?', Black: '?', ...headers, Result: result };
  delete merged.SetUp; delete merged.FEN;
  const escapeTag=v=>String(v).replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/[\r\n]/g,' ');
  const tagLines = Object.entries(merged).filter(([k])=>/^[A-Za-z]\w*$/.test(k)).map(([k, v]) => `[${k} "${escapeTag(v)}"]`);
  if (stateToFEN(root.state) !== stateToFEN(initialState())) {
    tagLines.push(`[SetUp "1"]`, `[FEN "${stateToFEN(root.state)}"]`);
  }
  const tokens = [];
  const san=move=>moveToString(move).replace(/[x:]/g,headers.GameType?sepForGameType(headers.GameType):':');
  const numText = (ply) => `${Math.floor(ply / 2) + 1}.${ply % 2 === 0 ? '' : '..'}`;
  const pushComments = (node, phase) => {
    for (const c of (node[phase] || [])) { const t = safeComment(c); if (t) tokens.push('{' + t + '}'); }
  };
  const fromNode = (node, ply) => {
    tokens.push(numText(ply));
    pushComments(node, 'commentsBefore');
    tokens.push(san(node.move) + (node.annotation || ''));
    pushComments(node, 'commentsAfter');
    continuation(node, ply + 1, false);
  };
  const continuation = (parent, ply, isFirst) => {
    if (parent.children.length === 0) return;
    const main = parent.children[0];
    if (ply % 2 === 0 || isFirst || main.commentsBefore?.length) tokens.push(numText(ply));
    pushComments(main, 'commentsBefore');
    tokens.push(san(main.move) + (main.annotation || ''));
    pushComments(main, 'commentsAfter');
    for (let i = 1; i < parent.children.length; i++) { tokens.push('('); fromNode(parent.children[i], ply); tokens.push(')'); }
    continuation(main, ply + 1, false);
  };
  continuation(root, root.state.plies, true);
  tokens.push(result);

  const moveLines = [];
  let line = '';
  for (const t of tokens) {
    if (line && (line + ' ' + t).length > 80) { moveLines.push(line); line = t; }
    else line = line ? `${line} ${t}` : t;
  }
  if (line) moveLines.push(line);
  return [...tagLines, '', ...moveLines].join('\n') + '\n';
}
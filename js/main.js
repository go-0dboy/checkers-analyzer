/**
 * @module main
 * Точка входа и оркестратор: режимы (analyze/setup), состояние UI,
 * синхронизация панелей, маршрутизация меню/клавиатуры, раскладка колонок
 * (вкладки + сворачивание в рейки + компактный режим).
 */
 
import {
  WHITE, BLACK, opposite,
  initialState, createState, cloneState,
  getLegalMoves, getMovesForPiece, getJumpSteps,
  getGameStatus, hasMandatoryCapture,
  colorOf, isKingPiece, pieceChar, moveToString, isDarkSquare,
  sepForGameType, setCaptureSep, stateToFEN, SIZE, rankOf, fenToState
} from './engine.js';
import { BoardUI } from './board.js';
import { GameHistory } from './history.js';
import { parsePDN, generatePDN, formatDate, detectResult } from './pdn.js';
import {
  pickAndReadFile, downloadText, downloadBlob, copyTextToClipboard, readTextFromClipboard,
  suggestFilename, loadPrefs, savePrefs, saveFileWithPicker,
  pickSaveHandle, writeHandle
} from './storage.js';
import { THEME_IDS, BOARD_IDS, bindThemePickers, updateThemeMenu, updateBoardMenu, closeThemeMenu, closeBoardMenu } from './themes.js';
import { showToast } from './toast.js';
import { saveSetupSVG } from './export.js';
import { initLibraryUI, getLibraryStats, sampleGames } from './library.js';
import { initSettings, getPanelPrefs, getSidePrefs, getOrderPrefs, getAutoPrefs } from './settings.js';
import { initOpeningsUI, getOpeningBook } from './openings.js';
import { initGamesDBUI, addCurrentToDb, getGamesDbStats } from './gamesdb.js';
import { idbSeedIfEmpty, idbAll, idbBulkPut } from './idb.js';

const $ = (sel) => document.querySelector(sel);
const boardUI = new BoardUI({
  boardEl: $('#board'),
  frameEl: $('#board-frame'),
  coords: {
    top: document.querySelector('[data-coords="files-top"]'),
    bottom: document.querySelector('[data-coords="files-bottom"]'),
    left: document.querySelector('[data-coords="ranks-left"]'),
    right: document.querySelector('[data-coords="ranks-right"]'),
  },
});
const history = new GameHistory({ container: $('#movelist') });

/* ── мутабельное состояние UI ── */
let mode = 'analyze';
let selected = null;
let activeHints = null;
let pending = null;
let gameHeaders = {};
let pendingSave = null;
let pasteMode = 'pdn';         // 'pdn' | 'fen' — что вставляет модалка
let headersSnapshot = null;
let setupBoard = null;
let setupTurn = WHITE;
let activeTool = 'w';

/* ── утилиты ── */
const plural = (n, [one, few, many]) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escPre = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }));
const isReal = (v) => typeof v === 'string' && v.trim() !== '' && v.trim() !== '?';
function countPieces(state, color) {
  let men = 0, kings = 0;
  for (const p of state.board) if (p && colorOf(p) === color) (isKingPiece(p) ? kings++ : men++);
  return { men, kings };
}
function lostPieces(rootState, state, color) {
  const r = countPieces(rootState, color), c = countPieces(state, color);
  const total = Math.max(0, (r.men + r.kings) - (c.men + c.kings));
  const kings = Math.min(total, Math.max(0, r.kings - c.kings));
  return { total, kings };
}

/* ── центральный цикл синхронизации ── */
history.onChange = () => { selected = null; activeHints = null; pending = null; sync(); };

function sync() {
  stopAutoCapture(); stopAutoStart();
  applyModeVisibility();
  if (mode === 'setup') { syncSetup(); drawAiArrow(); return; }
  const state = history.currentState;
  const status = getGameStatus(state);
  selected = null; activeHints = null; pending = null;
  renderAnalyze(history.lastMove);
  drawAiArrow();
  syncNav(); syncPlayerBars(); updateAnnButtons();
  document.dispatchEvent(new CustomEvent('app:sync'));
  $('#board').classList.toggle('game-over', status.over);
  scheduleAnalysis();
}
function renderAnalyze(lastMove = history.lastMove) {
  const state = history.currentState;
  const status = getGameStatus(state);
  const legal = status.over ? [] : getLegalMoves(state);
  boardUI.render(state, { lastMove, selected, hints: activeHints, movable: new Set(legal.map((m) => m.from)) });
}
function syncNav() {
  const inSetup = mode === 'setup';
  $('#btn-start').disabled = inSetup || !history.canBack;
  $('#btn-prev').disabled = inSetup || !history.canBack;
  $('#btn-next').disabled = inSetup || !history.canForward;
  $('#btn-end').disabled = inSetup || !history.canForward;
  const atRoot = history.current === history.root;
  const cbtn = $('#btn-comment'); if (cbtn) cbtn.disabled = inSetup || atRoot;
  const dbtn = $('#btn-delete-move'); if (dbtn) dbtn.disabled = inSetup || atRoot;
}

/* ── видимость и раскладка (вкладки, рейки, компакт) ── */
const SIDE_FOR = {
  'setup-meta-panel': 'setupTags',
  'meta-panel': 'meta',
  'notation-panel': 'notation',
  'openings-panel': 'openings',
  'library-panel': 'library',
  'gamesdb-panel': 'gamesdb',
  'analysis-panel': 'analysis',
};

const TAB_LABELS = { meta: 'Партия', notation: 'Нотация', library: 'Библиотека', openings: 'Дебюты', gamesdb: 'База', analysis: 'Анализ', setupTags: 'Теги' };

const TAB_ICON = { meta: 'П', notation: 'Н', library: 'Б', openings: 'Д', gamesdb: 'БЗ', analysis: 'А', setupTags: 'Т' };

function applyModeVisibility() {
  const setup = mode === 'setup';
  const show = getPanelPrefs();
  const vis = {
    'setup-meta-panel': setup && show.setupTags,
    'meta-panel': !setup && show.meta,
    'notation-panel': !setup && show.notation,
    'library-panel': !setup && show.library,
    'openings-panel': !setup && show.openings,
    'gamesdb-panel': !setup && show.gamesdb,
    'analysis-panel': !setup && show.analysis !== false,
  };
  for (const [id, v] of Object.entries(vis)) {
    const el = document.getElementById(id); if (!el) continue;
    el.dataset.forceHidden = v ? '' : '1';
    // hidden у видимых панелей выставляет applyLayout (вкладки);
    // скрытые здесь прячем сразу, чтобы не мелькали до раскладки.
    if (!v) el.hidden = true;
  }
  $('#setup-panel').hidden = !setup;
  $('#setup-fen-bar').hidden = !show.setupFen;
  $('#player-top').hidden = setup || !show.players;
  $('#player-bottom').hidden = setup || !show.players;
  $('#controls').hidden = setup;
  document.body.classList.toggle('compact', loadPrefs().compact !== false);
  applyLayout();
}

function applyLayout() {
  const left = $('#side-left'), right = $('#side-right');
  if (!left || !right) return;
  const sides = getSidePrefs();
  const order = getOrderPrefs();
  const orderVal = (key) => (key === 'setupTags' ? order.setup[key] : order.analyze[key]) ?? 0;
  const buckets = { left: [], right: [] };
  for (const [id, key] of Object.entries(SIDE_FOR)) {
    const el = document.getElementById(id);
    if (!el || el.dataset.forceHidden === '1') continue;
    buckets[sides[key] === 'left' ? 'left' : 'right'].push({ el, key, id });
  }
  for (const [name, col] of [['left', left], ['right', right]]) {
    const list = buckets[name].sort((a, b) => orderVal(a.key) - orderVal(b.key));
    let bar = col.querySelector('.col-tabs');
    if (!bar) { bar = document.createElement('div'); bar.className = 'col-tabs'; col.prepend(bar); }
    const collapsed = col.classList.contains('collapsed');
    let active = col.dataset.activeTab;
    if (!list.some((x) => x.id === active)) active = list[0]?.id || '';
    // лента вкладок пересоздаётся ТОЛЬКО при смене состава/активной/свёрнутости
    const sig = list.map((x) => x.id).join(',') + '|' + active + '|' + (collapsed ? 'c' : 'x');
    if (bar.dataset.sig !== sig) {
      bar.dataset.sig = sig;
      col.dataset.activeTab = active;
      bar.innerHTML = list.map((x) =>
        `<button class="col-tab${x.id === active && !collapsed ? ' active' : ''}" data-tab="${x.id}" title="${TAB_LABELS[x.key]}">` +
        `<span class="col-tab-ico">${TAB_ICON[x.key]}</span><span class="col-tab-txt">${TAB_LABELS[x.key]}</span></button>`).join('')
        + `<button class="col-collapse" data-collapse title="${collapsed ? 'Развернуть' : 'Свернуть'}">${collapsed ? '»' : '«'}</button>`;
    }
    // панели переставляем ТОЛЬКО при реальном изменении порядка
    // (appendChild переносит узел и перезапускает анимацию — избегаем)
    const want = list.map((x) => x.el);
    const cur = [...col.children].filter((el) => want.includes(el));
    const same = cur.length === want.length && cur.every((el, i) => el === want[i]);
    if (!same) for (const el of want) col.appendChild(el);
    // видимость переключаем точечно и только при смене значения
    for (const x of list) {
      const shouldHide = collapsed || x.id !== active;
      if (x.el.hidden !== shouldHide) x.el.hidden = shouldHide;
    }
  }
  const app = document.querySelector('.app');
  app.classList.toggle('rail-left', left.classList.contains('collapsed'));
  app.classList.toggle('rail-right', right.classList.contains('collapsed'));
}

function wireColumnTabs() {
  for (const col of [$('#side-left'), $('#side-right')]) {
    col?.addEventListener('click', (e) => {
      if (e.target.closest('[data-collapse]')) { col.classList.toggle('collapsed'); applyLayout(); return; }
      const t = e.target.closest('.col-tab');
      if (t) { col.classList.remove('collapsed'); col.dataset.activeTab = t.dataset.tab; applyLayout(); scheduleAnalysis(); }
    });
  }
}

/* ── плашки игроков (имена/турнир/счёт из тегов) ── */
function syncPlayerBars() {
  const inSetup = mode === 'setup';
  const state = inSetup ? { board: setupBoard, turn: setupTurn, plies: 0 } : history.currentState;
  const rootState = history.root.state;
  const status = inSetup ? { over: false, winner: null, reason: null } : getGameStatus(state);
  const mustCapture = !inSetup && !status.over && hasMandatoryCapture(state);
  const topColor = boardUI.flipped ? WHITE : BLACK, botColor = opposite(topColor);
  configureBar($('#player-top'), topColor, state, rootState, { over: status.over, winner: status.winner, reason: status.reason, active: !inSetup && !status.over && state.turn === topColor, mustCapture: mustCapture && state.turn === topColor });
  configureBar($('#player-bottom'), botColor, state, rootState, { over: status.over, winner: status.winner, reason: status.reason, active: !inSetup && !status.over && state.turn === botColor, mustCapture: mustCapture && state.turn === botColor });
}

function configureBar(barEl, color, state, rootState, ctx) {
  barEl.querySelector('.player-disc').className = 'player-disc ' + (color === WHITE ? 'disc-white' : 'disc-black');
  const nm = color === WHITE ? gameHeaders.White : gameHeaders.Black;
  barEl.querySelector('.player-name').textContent = isReal(nm) ? nm : (color === WHITE ? 'Белые' : 'Чёрные');
  const extra = [gameHeaders.Event, gameHeaders.Site,
    isReal(gameHeaders.Round) ? 'Тур ' + gameHeaders.Round : '', gameHeaders.Date]
    .filter((v) => isReal(v)).join(' · ');
  const metaEl = barEl.querySelector('.player-meta');
  metaEl.textContent = extra;
  metaEl.hidden = !extra;
  const eaten = lostPieces(rootState, state, opposite(color));
  const tray = barEl.querySelector('.captured-tray');
  tray.replaceChildren();
  for (let i = 0; i < eaten.total; i++) {
    const disc = document.createElement('span');
    disc.className = 'tray-disc ' + (opposite(color) === WHITE ? 'disc-white' : 'disc-black') + (i < eaten.kings ? ' king' : '');
    tray.appendChild(disc);
  }
  barEl.classList.toggle('active', !!ctx.active);
  barEl.classList.toggle('winner', ctx.over && ctx.winner === color);
  const cap = barEl.querySelector('.player-capture');
  if (cap) cap.hidden = !ctx.mustCapture;
  const res = barEl.querySelector('.player-result');
  if (res) {
    let txt = '';
    if (ctx.over) { if (ctx.winner === color) txt = 'Победа'; else if (ctx.winner === null) txt = 'Ничья'; }
    res.hidden = !txt;
    res.textContent = txt + (txt && isReal(gameHeaders.Result) && gameHeaders.Result !== '*' ? ' ' + gameHeaders.Result : '');
    res.className = 'player-result' + (txt === 'Победа' ? ' win' : txt === 'Ничья' ? ' draw' : '');
    res.title = ctx.over && ctx.reason ? ctx.reason : '';
  }
}

/* ── ввод на доске ── */
boardUI.on('squareclick', ({ sq }) => { if (mode === 'setup') { paintSetup(sq); return; } handleSquareClick(sq); });
boardUI.on('dragdrop', ({ from, to }) => { if (mode === 'setup') return; handleDragDrop(from, to); });
function handleSquareClick(sq) {
  stopAutoStart();
  const state = history.currentState;
  if (getGameStatus(state).over) return;
  if (pending) {
    const step = pending.nextSteps.find((s) => s.to === sq);
    if (step) { stopAutoCapture(); performJumpStep(step); maybeAutoCapture(); return; }
    if (sq === pending.current) { renderPending(); return; }
    return;
  }
  if (selected !== null) {
    const moves = getMovesForPiece(state, selected).filter((m) => m.to === sq);
    if (moves.length) { commitMove(pickMove(moves)); return; }
  }
  const piece = state.board[sq];
  if (piece && colorOf(piece) === state.turn) {
    const pieceMoves = getMovesForPiece(state, sq);
    if (pieceMoves.length) {
      if (pieceMoves[0].isCapture) { startCaptureSequence(sq); maybeAutoCapture(); return; }
      if (getAutoPrefs().move && pieceMoves.length === 1) { commitMove(pieceMoves[0]); return; }
      selectQuiet(sq, pieceMoves); return;
    }
  }
  selected = null; activeHints = null; renderAnalyze();
}
function handleDragDrop(from, to) {
  stopAutoStart();
  if (pending) {
    if (from === pending.current) { const step = pending.nextSteps.find((s) => s.to === to); if (step) { performJumpStep(step); return; } }
    renderPending(); return;
  }
  const state = history.currentState;
  const moves = getMovesForPiece(state, from).filter((m) => m.to === to);
  if (moves.length) commitMove(pickMove(moves));
  else { selected = null; activeHints = null; renderAnalyze(); }
}
function selectQuiet(sq, moves) { selected = sq; activeHints = moves.map((m) => ({ to: m.to, isCapture: false })); renderAnalyze(); }
function startCaptureSequence(sq) {
  const state = history.currentState;
  const series = getMovesForPiece(state, sq).filter((m) => m.isCapture);
  pending = { origin: sq, current: sq, path: [sq], captures: [], king: isKingPiece(state.board[sq]), midState: cloneState(state), allowedMoves: series, nextSteps: [] };
  pending.nextSteps = computeNextSteps();
  selected = null; activeHints = null; renderPending();
}
function computeNextSteps() {
  const k = pending.path.length;
  const allowedTo = new Set();
  for (const m of pending.allowedMoves) {
    if (m.path.length <= k) continue;
    let ok = true;
    for (let i = 0; i < k; i++) if (m.path[i] !== pending.path[i]) { ok = false; break; }
    if (ok) allowedTo.add(m.path[k]);
  }
  const raw = getJumpSteps(pending.midState, pending.current, pending.captures, pending.king);
  return raw.filter((s) => allowedTo.has(s.to));
}
function performJumpStep(step) {
  const color = pending.midState.turn;
  const next = cloneState(pending.midState);
  next.board[pending.current] = null;
  next.board[step.to] = pieceChar(color, step.king);
  pending.midState = next; pending.current = step.to;
  pending.path.push(step.to); pending.captures.push(step.captured); pending.king = step.king;
  pending.nextSteps = computeNextSteps();
  flashCapture(step.captured);
  if (pending.nextSteps.length) renderPending(); else finalizeCapture();
}
function finalizeCapture() {
  const state = history.currentState;
  const key = pending.path.join(',');
  const move = getLegalMoves(state).find((m) => m.path.join(',') === key) ?? {
    from: pending.origin, to: pending.current, path: [...pending.path], captures: [...pending.captures], king: pending.king, isCapture: true,
  };
  pending = null; commitMove(move);
}
const pickMove = (moves) => moves[0];

/* ── автоход и автобой ── */
const autoDelay = () => getAutoPrefs().delay;
let autoTimer = null;
function stopAutoCapture() { if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; } }
function maybeAutoCapture() {
  stopAutoCapture();
  if (!getAutoPrefs().capture || !pending) return;
  if (pending.nextSteps.length !== 1) return;
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (!pending) return;
    performJumpStep(pending.nextSteps[0]);
    maybeAutoCapture();
  }, autoDelay());
}
function flashCapture(idx) {
  const el = document.querySelector(`#board .square[data-sq="${idx}"]`);
  if (!el) return;
  el.classList.add('cap-flash');
  setTimeout(() => el.classList.remove('cap-flash'), autoDelay() + 80);
}
let autoStartTimer = null;
function stopAutoStart() { if (autoStartTimer) { clearTimeout(autoStartTimer); autoStartTimer = null; } }
function maybeAutoStart() {
  stopAutoStart();
  if (!getAutoPrefs().capture || mode !== 'analyze') return;
  const state = history.currentState;
  if (getGameStatus(state).over) return;
  const moves = getLegalMoves(state);
  if (!moves.length || !moves[0].isCapture || moves.length !== 1) return;
  const from = moves[0].from;
  autoStartTimer = setTimeout(() => {
    autoStartTimer = null;
    if (pending || mode !== 'analyze') return;
    startCaptureSequence(from);
    maybeAutoCapture();
  }, autoDelay());
}
function commitMove(move) { selected = null; activeHints = null; history.addMove(move); maybeAutoStart(); }
function renderPending() {
  const display = cloneState(pending.midState);
  for (const c of pending.captures) display.board[c] = null;
  const last = pending.path.length > 1 ? { from: pending.path[pending.path.length - 2], to: pending.current } : history.lastMove;
  boardUI.render(display, { lastMove: last, selected: pending.current, hints: pending.nextSteps.map((s) => ({ to: s.to, isCapture: true })), movable: new Set([pending.current]) });
}

/* ── расстановка позиции ── */
function enterSetup() {
  mode = 'setup';
  setupBoard = history.currentState.board.slice();
  setupTurn = history.currentState.turn;
  // ВАЖНО: переключатель «Ход» должен отражать реальную очередь хода,
  // иначе видимое состояние кнопок расходится с setupTurn и «Применить»
  // ставит не тот цвет.
  document.querySelectorAll('[data-turn-choice]').forEach((b) =>
    b.classList.toggle('active', b.dataset.turnChoice === setupTurn));
  boardUI.setSetupMode(true);
  headersSnapshot = { ...gameHeaders };
  fillSetupMetaFields();
  sync();
}

function exitSetup() { mode = 'analyze'; boardUI.setSetupMode(false); sync(); syncMetaPanel(); }
function syncSetup() { renderSetupBoard(); renderSetupMetaPreview(); $('#board').classList.remove('game-over'); }
function renderSetupBoard() { boardUI.render({ board: setupBoard, turn: setupTurn, plies: 0 }, {}); updateSetupFen(); }
function updateSetupFen() {
  const el = $('#setup-fen-text');
  if (!el || !setupBoard) return;
  const fen = stateToFEN({ board: setupBoard, turn: setupTurn, plies: 0 });
  el.textContent = fen; el.title = fen;
  const bar = $('#setup-fen-bar');
  if (bar) { bar.classList.add('bump'); clearTimeout(bar._bumpT); bar._bumpT = setTimeout(() => bar.classList.remove('bump'), 220); }
}
function paintSetup(sq) {
  if (!isDarkSquare(sq)) return;
  let tool = activeTool;
  if (tool === 'w' && rankOf(sq) === SIZE - 1) tool = 'W';
  else if (tool === 'b' && rankOf(sq) === 0) tool = 'B';
  setupBoard[sq] = tool === 'erase' ? null : tool;
  syncSetup();
}
document.querySelectorAll('.tool[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTool = btn.dataset.tool;
    document.querySelectorAll('.tool[data-tool]').forEach((b) => b.classList.toggle('active', b === btn));
  });
});
document.querySelectorAll('[data-turn-choice]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setupTurn = btn.dataset.turnChoice;
    document.querySelectorAll('[data-turn-choice]').forEach((b) => b.classList.toggle('active', b === btn));
    syncSetup();
  });
});
$('#btn-setup-clear').addEventListener('click', () => { setupBoard = new Array(64).fill(null); syncSetup(); });
$('#btn-setup-initial').addEventListener('click', () => { setupBoard = initialState().board.slice(); syncSetup(); });
$('#btn-setup-svg').addEventListener('click', saveSetupSVG);

/* ── загрузка FEN из буфера (режим расстановки) ── */
$('#btn-setup-fen-load')?.addEventListener('click', loadFenFromClipboard);

/** Строгая валидация и применение FEN к холсту. true только при успехе. */
function applyFenText(text) {
  const fen = String(text || '').trim();
  if (!fen) return false; // пусто — ничего не трогаем
  let st;
  try { st = fenToState(fen); } catch { return false; } // не FEN — не трогаем
  if (!st.board.some((p) => p)) return false; // FEN без шашек — не позиция
  // применяем ТОЛЬКО после успешного разбора
  setupBoard = st.board.slice();
  setupTurn = st.turn;
  document.querySelectorAll('[data-turn-choice]').forEach((b) => b.classList.toggle('active', b.dataset.turnChoice === setupTurn));
  syncSetup();
  showToast('Позиция загружена из FEN');
  return true;
}

/** Сначала буфер обмена; если пусто / нет доступа / не FEN — окно вставки. */
async function loadFenFromClipboard() {
  let text = null;
  try { text = await readTextFromClipboard(); } catch { text = null; }
  text = (text || '').trim();
  if (text && applyFenText(text)) return; // валидный FEN — применён
  openPasteModal(text, 'fen'); // иначе — окно вставки/правки (доска не тронута)
}

$('#btn-setup-cancel').addEventListener('click', () => { gameHeaders = headersSnapshot ? { ...headersSnapshot } : {}; exitSetup(); });
$('#btn-setup-apply').addEventListener('click', () => {
  const hasWhite = setupBoard.some((p) => p && colorOf(p) === WHITE);
  const hasBlack = setupBoard.some((p) => p && colorOf(p) === BLACK);
  if (!hasWhite || !hasBlack) { showToast('На доске нужны шашки обоих цветов', 'error'); return; }
  collectSetupMetaFields();
  history.reset(createState(setupBoard, setupTurn));
  exitSetup();
  showToast(`Позиция применена — ход ${setupTurn === WHITE ? 'белых' : 'чёрных'}`);
});

/* ── паспорт тегов в расстановке ── */
const SAVE_FIELDS = [['event', 'Event'], ['site', 'Site'], ['white', 'White'], ['black', 'Black'], ['date', 'Date'], ['round', 'Round']];
const smVal = (name) => $(`#sm-f-${name}`).value.trim();
const setSmVal = (name, v) => { $(`#sm-f-${name}`).value = v ?? ''; };
function fillSetupMetaFields() {
  for (const [name, key] of SAVE_FIELDS) {
    let v = gameHeaders[key];
    if (!v || v === '?') v = key === 'Date' ? formatDate() : '';
    setSmVal(name, v === '?' ? '' : v);
  }
  const sel = $('#sm-f-result');
  const r = gameHeaders.Result || '*';
  sel.value = [...sel.options].some((o) => o.value === r) ? r : '*';
}
function collectSetupMetaFields() {
  for (const [name, key] of SAVE_FIELDS) gameHeaders[key] = smVal(name) || '?';
  gameHeaders.Result = $('#sm-f-result').value || '*';
}
function renderSetupMetaPreview() {
  const pre = $('#sm-preview');
  if (!pre) return;
  const lines = []; let filled = 0;
  for (const [name, key] of SAVE_FIELDS) { const v = smVal(name); if (v && v !== '?') { lines.push(`[${key} "${escPre(v)}"]`); filled++; } }
  const res = $('#sm-f-result').value || '*';
  lines.push(`[Result "${escPre(res)}"]`); if (res !== '*') filled++;
  if (setupBoard) {
    const fen = stateToFEN({ board: setupBoard, turn: setupTurn, plies: 0 });
    if (fen !== stateToFEN(initialState())) { lines.push(`[SetUp "1"]`); lines.push(`[FEN "${escPre(fen)}"]`); }
  }
  pre.innerHTML = lines.length ? escPre(lines.join('\n')) : '<span class="pv-empty">Теги не заполнены — в файле будут значения «?».</span>';
  const cnt = $('#sm-count'); if (cnt) cnt.textContent = `${filled} / 7`;
  pre.classList.add('bump'); clearTimeout(pre._bumpT); pre._bumpT = setTimeout(() => pre.classList.remove('bump'), 220);
}
['event', 'site', 'white', 'black', 'date', 'round'].forEach((name) => {
  $(`#sm-f-${name}`)?.addEventListener('input', () => { collectSetupMetaFields(); renderSetupMetaPreview(); });
});
$('#sm-f-result')?.addEventListener('change', () => { collectSetupMetaFields(); renderSetupMetaPreview(); });

/* ── афиша метаданных в анализе ── */
const META_ICONS = {
  event: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  site: '<path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/>',
  date: '<rect x="4" y="5" width="16" height="16" rx="2.5"/><path d="M4 9h16M8 3v4M16 3v4"/>',
  round: '<path d="M9 4 7 20M17 4l-2 16M5 9h15M4 15h15"/>',
  tag: '<path d="M3.5 12.5 11 5a2 2 0 0 1 1.4-.6H19a1.5 1.5 0 0 1 1.5 1.5v6.6a2 2 0 0 1-.6 1.4l-7.5 7.5a2 2 0 0 1-2.8 0l-6.1-6.1a2 2 0 0 1 0-2.8Z"/><circle cx="16" cy="8" r="1.4" fill="currentColor" stroke="none"/>',
};
const svgIco = (key) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${META_ICONS[key]}</svg>`;
function parseResult(r) {
  if (!isReal(r)) return { white: false, black: false, draw: false, live: false };
  if (r === '1-0' || r === '2-0') return { white: true, black: false, draw: false, live: false };
  if (r === '0-1' || r === '0-2') return { white: false, black: true, draw: false, live: false };
  if (r === '1/2-1/2' || r === '1-1') return { white: false, black: false, draw: true, live: false };
  return { white: false, black: false, draw: false, live: true };
}
function syncMetaPanel() {
  const body = $('#meta-body'); if (!body) return;
  const h = gameHeaders || {};
  const white = h.White, black = h.Black, result = h.Result;
  const pr = parseResult(result);
  const hasMatch = isReal(white) || isReal(black) || (isReal(result) && result !== '*');
  const tags = [];
  if (isReal(h.Event)) tags.push(['event', h.Event]);
  if (isReal(h.Site)) tags.push(['site', h.Site]);
  if (isReal(h.Date)) tags.push(['date', h.Date]);
  if (isReal(h.Round)) tags.push(['round', h.Round]);
  if (!hasMatch && tags.length === 0) {
    body.innerHTML = `<div class="meta-empty">${svgIco('tag')}<span>Метаданные партии появятся<br>после загрузки или сохранения PDN</span></div>`;
    return;
  }
  let html = '';
  if (hasMatch) {
    const wName = isReal(white) ? esc(white) : '—', bName = isReal(black) ? esc(black) : '—';
    const wCls = 'meta-player' + (pr.white ? ' win' : pr.black ? ' lose' : ''), bCls = 'meta-player' + (pr.black ? ' win' : pr.white ? ' lose' : '');
    const wNameCls = 'pname' + (isReal(white) ? '' : ' empty-name'), bNameCls = 'pname' + (isReal(black) ? '' : ' empty-name');
    let score = '';
    if (isReal(result)) { const sCls = 'meta-score' + (pr.draw ? ' draw' : pr.live ? ' live' : ''); score = `<span class="${sCls}">${esc(result)}</span>`; }
    html += `<div class="meta-match"><div class="meta-players">` +
      `<div class="${wCls}"><span class="meta-disc disc-white"></span><span class="${wNameCls}" title="${esc(white || '')}">${wName}</span></div>` +
      `<div class="${bCls}"><span class="meta-disc disc-black"></span><span class="${bNameCls}" title="${esc(black || '')}">${bName}</span></div>` +
      `</div>${score}</div>`;
  }
  if (tags.length) {
    const chips = tags.map(([k, v]) => `<span class="meta-chip" title="${esc(v)}">${svgIco(k)}<span class="chip-val">${esc(v)}</span></span>`).join('');
    html += `<div class="meta-tags${hasMatch ? ' after-match' : ''}">${chips}</div>`;
  }
  body.innerHTML = html;
}

/* ── модалки ── */
const modal = $('#pdn-modal'), pdnText = $('#pdn-text');
function openPasteModal(prefill = '', mode = 'pdn') {
  pasteMode = mode;
  $('#pdn-modal-title').textContent = mode === 'fen' ? 'Загрузка FEN' : 'Загрузка PDN';
  pdnText.readOnly = false; pdnText.value = prefill;
  $('#pdn-apply').textContent = mode === 'fen' ? 'Применить' : 'Загрузить';
  modal.classList.remove('closing'); modal.hidden = false;
  setTimeout(() => pdnText.focus(), 80);
}
function closeModal() {
  if (modal.hidden || modal.classList.contains('closing')) return;
  modal.classList.add('closing');
  setTimeout(() => { modal.classList.remove('closing'); modal.hidden = true; }, 170);
}
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });

$('#pdn-apply').addEventListener('click', () => {
  if (pasteMode === 'fen') {
    if (applyFenText(pdnText.value)) closeModal();
    else showToast('Некорректный FEN — проверьте строку', 'error', 3600);
    return;
  }
  try { loadPDNText(pdnText.value); closeModal(); } catch (err) { showToast(err.message, 'error', 4200); }
});

const saveModal = $('#save-modal');
const saveVal = (name) => $(`#save-f-${name}`).value.trim();
const setSaveVal = (name, v) => { $(`#save-f-${name}`).value = v ?? ''; };
function fillSaveFields() {
  for (const [name, key] of SAVE_FIELDS) { let v = gameHeaders[key]; if (!v || v === '?') v = key === 'Date' ? formatDate() : ''; setSaveVal(name, v === '?' ? '' : v); }
  const r = gameHeaders.Result || detectResult(history) || '*';
  const sel = $('#save-f-result'); sel.value = [...sel.options].some((o) => o.value === r) ? r : '*';
}
function collectSaveFields() { for (const [name, key] of SAVE_FIELDS) gameHeaders[key] = saveVal(name) || '?'; gameHeaders.Result = $('#save-f-result').value || '*'; }
function openSaveModal() {
  fillSaveFields();
  $('#save-title-text').textContent =
    pendingSave === 'clip' ? 'Сохранить PDN — в буфер обмена' :
    pendingSave === 'gdb' ? 'Сохранить партию в базу — теги' :
    'Сохранить PDN — в файл';
  saveModal.classList.remove('closing'); saveModal.hidden = false;
  setTimeout(() => $('#save-f-white').focus(), 80);
}
function closeSaveModal() {
  if (saveModal.hidden || saveModal.classList.contains('closing')) return;
  saveModal.classList.add('closing');
  setTimeout(() => { saveModal.classList.remove('closing'); saveModal.hidden = true; pendingSave = null; }, 170);
}

async function applySave() {
  collectSaveFields(); syncMetaPanel();
  const pdn = currentPDN(), channel = pendingSave;
  closeSaveModal();
  if (channel === 'file') {
    try {
      const res = await saveFileWithPicker(suggestFilename(gameHeaders), pdn, 'application/x-draughts-pdn', { description: 'Партия PDN', extensions: ['.pdn'] });
      if (res === 'fs') showToast('Файл PDN сохранён');
      else if (res === 'download') showToast('PDN сохранён (скачивание)');
    } catch (err) { showToast(err.message, 'error'); }
  } else if (channel === 'gdb') { await addCurrentToDb(gameHeaders, currentPDN()); }
  else { try { await copyTextToClipboard(pdn); showToast('PDN скопирован в буфер обмена'); } catch (err) { showToast(err.message, 'error'); } }
}
saveModal.addEventListener('click', (e) => { if (e.target === saveModal || e.target.closest('[data-close]')) closeSaveModal(); });
$('#save-apply').addEventListener('click', applySave);

const commentModal = $('#comment-modal'), commentText = $('#comment-text');
let commentTarget = null;
history.onEditComment = ({ node, phase, index }) => openCommentModal(node, phase, index);
function openCommentModal(node, phase, index) {
  if (!node || node === history.root) return;
  const arr = phase === 'before' ? node.commentsBefore : node.commentsAfter;
  commentTarget = { node, phase, index };
  commentText.value = (index != null && arr[index] != null) ? arr[index] : '';
  $('#comment-title-text').textContent = (index != null ? 'Редактировать комментарий' : 'Новый комментарий') + ' · ' + (phase === 'before' ? 'до ' : 'после ') + moveToString(node.move);
  $('#comment-delete').hidden = !(index != null && arr[index] != null);
  commentModal.classList.remove('closing'); commentModal.hidden = false;
  setTimeout(() => commentText.focus(), 80);
}
function closeCommentModal() {
  if (commentModal.hidden || commentModal.classList.contains('closing')) return;
  commentModal.classList.add('closing');
  setTimeout(() => { commentModal.classList.remove('closing'); commentModal.hidden = true; commentTarget = null; }, 170);
}
function applyComment() {
  if (!commentTarget) { closeCommentModal(); return; }
  const { node, phase, index } = commentTarget;
  const arr = phase === 'before' ? node.commentsBefore : node.commentsAfter;
  const val = commentText.value;
  if (val.trim() === '') { if (index != null) arr.splice(index, 1); }
  else if (index != null) arr[index] = val;
  else arr.push(val);
  closeCommentModal(); history.render();
}
function deleteComment() {
  if (!commentTarget || commentTarget.index == null) { closeCommentModal(); return; }
  const { node, phase, index } = commentTarget;
  (phase === 'before' ? node.commentsBefore : node.commentsAfter).splice(index, 1);
  closeCommentModal(); history.render();
}
commentModal.addEventListener('click', (e) => { if (e.target === commentModal || e.target.closest('[data-close]')) closeCommentModal(); });
$('#comment-apply').addEventListener('click', applyComment);
$('#comment-delete').addEventListener('click', deleteComment);
$('#btn-comment').addEventListener('click', () => { if (history.current === history.root) return; openCommentModal(history.current, 'after', null); });

/* ── характеристики хода ── */
document.querySelectorAll('#ann-group [data-ann]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const node = history.current;
    if (!node || node === history.root) return;
    const sym = btn.dataset.ann;
    node.annotation = (node.annotation === sym) ? '' : sym;
    history.render();
    updateAnnButtons();
  });
});
function updateAnnButtons() {
  const node = history.current;
  const cur = (node && node !== history.root) ? (node.annotation || '') : '';
  const dis = !node || node === history.root || mode === 'setup';
  document.querySelectorAll('#ann-group [data-ann]').forEach((b) => {
    b.classList.toggle('active', b.dataset.ann === cur);
    b.disabled = dis;
  });
}
$('#btn-delete-move').addEventListener('click', () => {
  if (history.current === history.root) return;
  const extra = history.subtreeSize(history.current) - 1;
  if (extra > 0) {
    const msg = `Удалить ход вместе с продолжением ветки (ещё ${extra} ${plural(extra, ['ход', 'хода', 'ходов'])})?`;
    if (!confirm(msg)) return;
  }
  if (history.deleteCurrent()) showToast(extra > 0 ? 'Ход и продолжение ветки удалены' : 'Ход удалён');
});

/* ── загрузка/сохранение PDN ── */
function loadPDNText(text) {
  const parsed = parsePDN(text);
  gameHeaders = {};
  for (const key of ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result', 'GameType']) if (parsed.headers[key]) gameHeaders[key] = parsed.headers[key];
  history.loadFromTree(parsed.rootState, parsed.tree);
  syncMetaPanel();
  const skipped = parsed.skipped || [];
  if (skipped.length) {
    const sample = skipped.slice(0, 5).map((s) => s.raw).join(', ');
    showToast(`Загружено с предупреждением: пропущено недопустимых ходов: ${skipped.length} (${sample}${skipped.length > 5 ? ', …' : ''}) — проверьте файл`, 'error', 8000);
  } else {
    showToast(parsed.result ? `Партия загружена · результат ${parsed.result}` : 'Партия загружена');
  }
}
function currentPDN() { return generatePDN(history, gameHeaders); }

/* ── меню и команды ── */
function closeAllSubmenus() { document.querySelectorAll('.menu-group.open').forEach((g) => g.classList.remove('open')); }
function closeDrawer() { $('#main-menu').classList.remove('open'); $('#menu-toggle').classList.remove('open'); $('#menu-toggle').setAttribute('aria-expanded', 'false'); }
$('#menu-toggle').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = $('#main-menu').classList.toggle('open');
  $('#menu-toggle').classList.toggle('open', open);
  $('#menu-toggle').setAttribute('aria-expanded', String(open));
  closeThemeMenu(); closeBoardMenu();
});
document.querySelectorAll('[data-toggle]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const group = btn.closest('.menu-group');
    const wasOpen = group.classList.contains('open');
    closeAllSubmenus();
    if (!wasOpen) group.classList.add('open');
  });
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu-group')) closeAllSubmenus();
  if (!e.target.closest('#main-menu') && !e.target.closest('#menu-toggle')) closeDrawer();
});

// «+» в базе партий — открыть диалог тегов и сохранить в базу
document.addEventListener('app:gdb-add', () => { pendingSave = 'gdb'; openSaveModal(); });

document.addEventListener('app:settings', () => { applyLayout(); sync(); });
async function runAction(action) {
  switch (action) {
    case 'analyze': if (mode === 'setup') exitSetup(); history.toEnd(); break;
    case 'setup': enterSetup(); break;
    case 'load-file': {
      let text;
      try { text = await pickAndReadFile($('#file-input')); } catch (err) { showToast(err.message, 'error'); break; }
      if (text === null) break;
      try { loadPDNText(text); } catch (err) { showToast(err.message, 'error', 4200); openPasteModal(text); }
      break;
    }
    case 'load-clip': {
      let text;
      try { text = await readTextFromClipboard(); } catch { showToast('Нет доступа к буферу — вставьте PDN вручную', 'error', 3600); openPasteModal(); break; }
      try { loadPDNText(text); } catch (err) { showToast(err.message, 'error', 4200); openPasteModal(text); }
      break;
    }
    case 'save-file': pendingSave = 'file'; openSaveModal(); break;
    case 'save-clip': pendingSave = 'clip'; openSaveModal(); break;
    case 'new-game':
      if (mode === 'setup') { mode = 'analyze'; boardUI.setSetupMode(false); }
      gameHeaders = {}; setCaptureSep(':'); history.reset(initialState()); syncMetaPanel();
      showToast('Новая партия — ход белых'); break;
  }
}
document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => { closeAllSubmenus(); closeDrawer(); runAction(btn.dataset.action); });
});
$('#btn-start').addEventListener('click', () => history.toStart());
$('#btn-prev').addEventListener('click', () => history.back());
$('#btn-next').addEventListener('click', () => history.forward());
$('#btn-end').addEventListener('click', () => history.toEnd());

function flipBoard() {
  boardUI.toggleFlip(); // синхронно перерисовывает клетки и data-sq
  savePrefs({ flipped: boardUI.flipped });
  syncPlayerBars();
  drawAiArrow(); // стрелка перерисовывается под новую ориентацию
}

$('#btn-flip').addEventListener('click', flipBoard);
$('#btn-new').addEventListener('click', () => { if (!history.isEmpty && !confirm('Начать новую партию? Текущие ходы будут сброшены.')) return; runAction('new-game'); });
window.addEventListener('keydown', (e) => {
  if (!modal.hidden || !saveModal.hidden || !commentModal.hidden) { if (e.key === 'Escape') { closeModal(); closeSaveModal(); closeCommentModal(); } return; }
  if (e.target.closest('textarea, input')) return;
  switch (e.key) {
    case 'ArrowLeft': e.preventDefault(); history.back(); break;
    case 'ArrowRight': e.preventDefault(); history.forward(); break;
    case 'Home': history.toStart(); break;
    case 'End': history.toEnd(); break;
    case 'f': case 'F': case 'а': case 'А': flipBoard(); break;
  }
});

/* ── ИИ-анализ (локальный движок в воркере, устойчивый к ошибкам) ── */
let aiWorker = null, aiSeq = 0, aiTimer = null, aiWatchdog = null, pendingFen = null;
let aiPending = 0;   // сколько сообщений ещё считает воркер
const lastAi = { result: null, grade: null, book: [], stats: [] };
function ensureAi() {
  if (aiWorker !== null) return aiWorker;
  try {
    aiWorker = new Worker('js/ai-worker.js', { type: 'module' });
    aiWorker.onmessage = onAi;
    aiWorker.onerror = () => { aiWorker = false; aiPending = 0; lastAi.result = null; lastAi.grade = null; $('#analysis-body').textContent = 'Ошибка воркера. Повторите анализ.'; };
    
    if (verifiedTb4) aiWorker.postMessage({ cmd: 'tb4-load', blob: verifiedTb4 });
    
    if (loadPrefs().aiWeights) aiWorker.postMessage({ cmd:'weights', weights: loadPrefs().aiWeights });
    document.dispatchEvent(new CustomEvent('ai-ready'));
  } catch { aiWorker = false; }
  return aiWorker;
}
function onAi(e) {
  const { id, result, grade, error, type } = e.data || {};
  if (type === 'tb4-ready') { tbStatus('Проверенная база 4 фигур подключена'); return; }
  if (type === 'tb4-error') { verifiedTb4 = null; tbStatus('Ошибка базы 4 фигур: ' + error); return; }
  if (id !== aiSeq) return;
  aiPending = Math.max(0, aiPending - 1);
  if (pendingFen !== stateToFEN(history.currentState)) return;
  if (error) {
    console.warn('ai:', error);
    lastAi.result = null;
    lastAi.grade = null;
    $('#analysis-body').textContent = 'Ошибка анализа: ' + error;
    renderAnalysis();
    return;
  }
  if (result) { lastAi.result = result; lastAi.fen = pendingFen; }
  if (grade !== undefined) lastAi.grade = grade;
  renderAnalysis();
}function scheduleAnalysis() { clearTimeout(aiTimer); aiTimer = setTimeout(doAnalysis, 250); }

function collectKnowledge(fen) {
  try {
    const book = (typeof getOpeningBook === 'function') ? (getOpeningBook().get(fen) || []) : [];
    const lib  = (typeof getLibraryStats === 'function') ? (getLibraryStats(fen) || []) : [];
    const gdb  = (typeof getGamesDbStats === 'function') ? (getGamesDbStats(fen) || []) : [];
    return { book, stats: [...lib, ...gdb] };
  } catch (e) {
    console.warn('knowledge:', e);
    return { book: [], stats: [] };
  }
}

function doAnalysis() {
  const body = $('#analysis-body');
  if (!body || mode === 'setup' || $('#analysis-panel')?.hidden || loadPrefs().analysisOn === false) return;
  aiSeq++;
  const id = aiSeq, depth = Number(loadPrefs().analysisDepth) || 6;
  const timeMs = Number(loadPrefs().aiTime) || (depth <= 4 ? 500 : depth <= 6 ? 1200 : 2500);
  
  const state = history.currentState, parent = history.current.parent;
  lastAi.result = null; lastAi.grade = null; drawAiArrow();
  body.innerHTML = '<div class="lib-empty">Считаем…</div>';

  // знания: дебютная книга + статистика баз (если настройка включена)
  let extra = null;
  if (loadPrefs().aiKnowledge !== false) {
    try {
      const fen = stateToFEN(state);
      extra = {
        book: (typeof getOpeningBook === 'function') ? (getOpeningBook().get(fen) || []) : [],
        stats: [
          ...((typeof getLibraryStats === 'function') ? (getLibraryStats(fen) || []) : []),
          ...((typeof getGamesDbStats === 'function') ? (getGamesDbStats(fen) || []) : []),
        ],
      };
    } catch (e) { console.warn('knowledge:', e); extra = null; }
  }
  lastAi.book = extra?.book || [];
  lastAi.stats = extra?.stats || [];

if (ensureAi()) {
    // воркер ещё считает прежний расчёт — убиваем и стартуем заново,
    // иначе новый запрос будет стоять в очереди и панель покажет старое
    if (aiPending > 0) { aiWorker.terminate(); aiWorker = null; aiPending = 0; ensureAi(); }
    pendingFen = stateToFEN(state);
    aiPending += parent ? 2 : 1;
    aiWorker.postMessage({ id, type: 'analyze', state, opts: { depth, timeMs, lines: 8 }, extra });
    if (parent) aiWorker.postMessage({ id, type: 'grade', before: parent.state, after: state, opts: { depth, timeMs: 700 }, extra });
    if (!parent) lastAi.grade = null;
  } else { 
    Promise.all([import('./ai.js'), import('./verified-tablebase.js')]).then(async ([ai, tb]) => {
      await tb.initializeTablebase();
      if (verifiedTb4) await tb.installDense4(verifiedTb4);
      if (id !== aiSeq) return;
      ai.setWeights(loadPrefs().aiWeights || null);
      lastAi.result = ai.analyze(state, { depth: 4, timeMs: 400, lines: 8 }, extra);
      lastAi.fen = stateToFEN(state);
      lastAi.grade = parent ? ai.gradeMove(parent.state, state, { depth: 4, timeMs: 300 }, extra) : null;
      renderAnalysis();
    }).catch(err => { if (id === aiSeq) body.textContent = 'Ошибка анализа: ' + err.message; });
  }
}

const fmtScore = (sw) => ((sw > 0 ? '+' : '') + (sw / 100).toFixed(2));
function renderAnalysis() {
  const body = $('#analysis-body'); if (!body) return;
  const r = lastAi.result, g = lastAi.grade;
  if (!r) { drawAiArrow(); return; }
  if (r.over) { body.innerHTML = `<div class="lib-empty">Партия окончена${r.winner ? ' · победа ' + (r.winner === 'w' ? 'белых' : 'чёрных') : ' · ничья'}</div>`; drawAiArrow(); return; }
  const p = r.scoreWhite / 100;
  const who = p > 0.35 ? 'лучше у белых' : p < -0.35 ? 'лучше у чёрных' : 'равная борьба';
  let html = `<div class="ai-eval"><span class="ai-score">${(p > 0 ? '+' : '') + p.toFixed(2)}</span><span class="ai-who">${who}</span><span class="ai-meta">${r.depth ? "глубина " + r.depth : "статическая оценка"} · ${r.nodes.toLocaleString()} поз.</span></div>`;
  if (g) {
    const delta = -g.loss;
    const pos = 50 + Math.max(-1, Math.min(1, delta / 200)) * 50;
    const cls = g.loss <= 15 ? 'good' : g.loss <= 40 ? 'ok' : g.loss <= 90 ? 'bad' : 'blunder';
    const val = (delta > 0 ? '+' : '') + (delta / 100).toFixed(2);
    html += `<div class="ai-movebar ${cls}" title="Изменение оценки последним ходом"><span class="ai-movebar-mark" style="left:${pos.toFixed(1)}%"></span></div><div class="ai-movebar-note">${val}${g.loss > 40 && g.bestSan ? ` · сильнее ${g.bestSan}` : ''}</div>`;
  }
  
  html += `<div class="ai-lines">` + r.lines.map((l, i) => {
  const mb = (lastAi.book || []).find((b) => b.from === l.move.from && b.to === l.move.to);
  const ms = (lastAi.stats || []).find((s) => s.from === l.move.from && s.to === l.move.to);
  const badges = (mb ? `<span class="ai-badge book" title="Дебют: ${esc(mb.name)}">${esc(mb.name)}</span>` : '') +
    (ms ? `<span class="ai-badge stat" title="В базах: ${ms.total} партий (${ms.w}–${ms.d}–${ms.l})">${ms.total}·${Math.round(((ms.w + 0.5 * ms.d) / ms.total) * 100)}%</span>` : '');
  return `<div class="ai-line" data-ai="${i}" title="Сыграть ход ${l.san}">` +
    `<span class="ai-n">${i + 1}.</span><b class="ai-mv">${l.san}</b><span class="ai-ls">${fmtScore(l.scoreWhite)}</span>` +
    `<span class="ai-sub">${badges}<span class="ai-pv">${l.pv}</span></span></div>`;
}).join('') + `</div>`;

  body.innerHTML = html;
  drawAiArrow();
}

$('#analysis-body')?.addEventListener('click', (e) => {
  const line = e.target.closest('.ai-line[data-ai]'); if (!line) return;
  const l = lastAi.result?.lines?.[Number(line.dataset.ai)];
  if (l?.move && lastAi.fen === stateToFEN(history.currentState)) playAiMove(l.move);
});
function playAiMove(mv) {
  const state = history.currentState;
  if (getGameStatus(state).over) return;
  const candidates = getLegalMoves(state).filter((m) => m.from === mv.from && m.to === mv.to);
  if (!candidates.length) { showToast('Этот ход недоступен в текущей позиции', 'error'); return; }
  const move = candidates.find((m) => m.path.length === (mv.path?.length || 0) && m.path.every((s, i) => s === mv.path[i]) && m.captures.length === mv.captures.length && m.captures.every((s, i) => s === mv.captures[i]));
  if (!move) { showToast('Маршрут хода не совпадает', 'error'); return; }
  commitMove(move);
}
(function ensureArrow() {
  if (!document.getElementById('ai-arrow')) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'ai-arrow';
    $('#board').appendChild(svg);
  }
})();
function drawAiArrow() {
  const svg = document.getElementById('ai-arrow'); if (!svg) return;
  const boardEl = $('#board');
  const mv = lastAi.result?.lines?.[0]?.move;
  
  const show = mv && mode !== 'setup' && !$('#analysis-panel')?.hidden &&
  loadPrefs().analysisOn !== false && loadPrefs().aiArrow !== false &&
  !lastAi.result?.over && lastAi.fen === stateToFEN(history.currentState);
  
  if (!show) { svg.innerHTML = ''; svg.style.display = 'none'; return; }
  const squares = [...boardEl.children].filter((el) => el.classList.contains('square'));
  const dFrom = squares.findIndex((el) => Number(el.dataset.sq) === mv.from);
  const dTo = squares.findIndex((el) => Number(el.dataset.sq) === mv.to);
  if (dFrom < 0 || dTo < 0) { svg.style.display = 'none'; return; }
  const W = boardEl.clientWidth || 600, H = boardEl.clientHeight || 600;
  const x1 = ((dFrom & 7) + .5) / 8 * W, y1 = ((dFrom >> 3) + .5) / 8 * H;
  const x2 = ((dTo & 7) + .5) / 8 * W, y2 = ((dTo >> 3) + .5) / 8 * H;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.style.display = 'block';
  const sw = Math.max(4, W * 0.018);
  svg.innerHTML = `<defs><marker id="ai-arrow-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(142,196,111,.85)"></path></marker></defs><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(142,196,111,.8)" stroke-width="${sw}" stroke-linecap="round" marker-end="url(#ai-arrow-head)"></line>`;
}

window.addEventListener('resize', () => drawAiArrow());



/* ── эндшпильные базы v2 (бинарные .bin): расчёт/сохранение/подключение ── */
let tbWorker = null, verifiedTb4 = null;
const tbBlobs = new Map();   // k → Blob подключённых баз (анализ + «lower» для расчёта)
const tbHandles = new Map(); // k → handle файла автосохранения: СВОЙ на каждый k
const tbStatus = (t) => { const el = $('#tb-status'); if (el) el.textContent = t; };
function ensureTB() {
  if (tbWorker === false) return null;
  if (tbWorker) return tbWorker;
  try {
    const w = new Worker('js/tb-worker.js', { type: 'module' });
    w.onmessage = onTb;
    w.onerror = (e) => { console.warn('tb worker error:', e); tbWorker = false; };
    tbWorker = w;
  } catch (e) { console.warn('tb worker init:', e); tbWorker = false; return null; }
  return tbWorker;
}
function tbConnect(k, blob) {
  tbBlobs.set(k, blob);
  // RTB2 остаются доступны архиву/экспериментальному решателю, но не анализу.
}
function onTb(e) {
  const d = e.data || {};
  if (d.progress != null) tbStatus(`${d.phase}… ${Math.round(d.progress * 100)}%`);
  if (d.error) showToast('База: ' + d.error, 'error', 6000);
  if (d.lowerReady != null) tbStatus(`младшая база ${d.lowerReady} загружена`);
  if (d.done !== undefined) {
    const k = Number($('#tb-k')?.value || 0);
    if (d.done) {
      if (d.buf) {
        tbConnect(k, new Blob([d.buf], { type: 'application/octet-stream' }));
        tbStatus(`готово · база RTB2 ${k} сохранена (не используется в анализе)`);
        showToast(`База RTB2 ${k} рассчитана (не используется в анализе)`);
      } else if (tbHandles.get(k)?.getFile) {
        tbHandles.get(k).getFile().then((f) => { tbConnect(k, f); tbStatus(`готово · база ${k} из файла`); showToast(`База RTB2 ${k} записана в файл (не используется в анализе)`); }).catch(() => {});
      } else {
        tbStatus('готово · положите .bin в data/ и добавьте в manifest.json');
        showToast('База рассчитана — положите .bin в data/ и добавьте в manifest.json', 'ok', 6000);
      }
      savePrefs({ tbDoneK: Math.max(loadPrefs().tbDoneK || 0, k) });
    } else tbStatus('прервано');
  }
}
$('#tb-run')?.addEventListener('click', async () => {
  const k = Number($('#tb-k')?.value || 3);
  if (k >= 5 && !confirm('5+ фигур — сотни МБ на диске и долгий расчёт. Продолжить?')) return;
  else if (k >= 4 && !confirm('4 фигуры — десятки МБ. Продолжить?')) return;
  const w = ensureTB();
  if (!w) { showToast('Расчёт баз недоступен в этом браузере', 'error'); return; }
  // свой файл на каждый k: расчёт большего k НЕ трогает младшие файлы
  if (!globalThis.CheckersAndroid && window.showSaveFilePicker && !tbHandles.get(k)) {
    try {
      tbHandles.set(k, await window.showSaveFilePicker({ suggestedName: `tb-${k}.bin`, types: [{ description: 'Эндшпильная база', accept: { 'application/octet-stream': ['.bin'] } }] }));
    } catch (e) { if (e?.name === 'AbortError') { /* отмена диалога — считаем без файла, база подключится из памяти */ } }
  }
  if (tbHandles.get(k)) w.postMessage({ cmd: 'set-file', handle: tbHandles.get(k) });
  for (const [k2, blob] of tbBlobs) if (k2 < k) w.postMessage({ cmd: 'lower', k: k2, blob });
  tbStatus('старт…');
  w.postMessage({ cmd: 'run', k });
});
$('#tb-pause')?.addEventListener('click', () => { tbWorker?.postMessage({ cmd: 'pause' }); tbStatus('пауза (всё решённое — в файле)'); });
$('#tb-export')?.addEventListener('click', async () => {
  const k = Number($('#tb-k')?.value || 3);
  const blob = k === 4 && verifiedTb4 ? verifiedTb4 : tbBlobs.get(k);
  if (!blob) { showToast('База этого размера ещё не рассчитана', 'error'); return; }
  if (!globalThis.CheckersAndroid && window.showSaveFilePicker) {
    try {
      const native = k === 4 && verifiedTb4;
      const h = await window.showSaveFilePicker({ suggestedName: native ? '01-endgames-4.jstb2' : `tb-${k}.bin`, types: [{ description: 'Эндшпильная база', accept: { 'application/octet-stream': [native ? '.jstb2' : '.bin'] } }] });
      const w = await h.createWritable(); await w.write(blob); await w.close();
      showToast('База сохранена — можно положить в data/');
      return;
    } catch (e) { if (e?.name === 'AbortError') return; }
  }
  try {
    const name = k === 4 && verifiedTb4 ? '01-endgames-4.jstb2' : `tb-${k}.bin`;
    const res = await downloadBlob(name, blob);
    if (res) showToast('База сохранена в файл');
  } catch (err) { showToast(err.message, 'error'); }
});
async function connectVerified4(blob) {
  const tb = await import('./verified-tablebase.js');
  await tb.verifyDense4(blob);
  verifiedTb4 = blob;
  if (aiWorker && aiPending > 0) { aiWorker.terminate(); aiWorker = null; aiPending = 0; }
  else if (aiWorker) aiWorker.postMessage({ cmd: 'tb4-load', blob });
  tbStatus('Проверенная база 4 фигур подключена'); scheduleAnalysis();
}
$('#tb-bundled4')?.addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  const button = e.currentTarget;
  try {
    tbStatus('Проверка встроенной базы 4 фигур…');
    const r = await fetch('data/01-endgames-4.jstb2');
    if (!r.ok) throw new Error('Встроенная база недоступна');
    await connectVerified4(await r.blob());
  } catch (err) { tbStatus(err.message); showToast(err.message, 'error'); }
  finally { button.disabled = false; }
});
$('#tb-import')?.addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  if (f.name.toLowerCase().endsWith('.jstb2')) {
    try { await connectVerified4(f); }
    catch (err) { showToast(err.message, 'error'); }
    return;
  }
  const k = Number(/tb-(\d+)\.bin/.exec(f.name)?.[1] || 0);
  if (!k) { showToast('Имя файла должно быть tb-<k>.bin', 'error'); return; }
  tbConnect(k, f);
  tbStatus(`база RTB2 ${k} сохранена (не используется в анализе) из файла`);
  showToast(`База RTB2 ${k} сохранена, но не используется в анализе`);
});


/* ── обучение весов оценки (библиотека + самоигра) ── */
let trainWorker = null, curWeights = loadPrefs().aiWeights || null;
const trainStatus = (t) => { const el = $('#train-status'); if (el) el.textContent = t; };
function applyWeights(w) { curWeights = w; savePrefs({ aiWeights: w }); if (aiWorker) aiWorker.postMessage({ cmd: 'weights', weights: w }); scheduleAnalysis(); }
function ensureTrain() {
  if (trainWorker) return trainWorker;
  try {
    trainWorker = new Worker('js/train-worker.js', { type: 'module' });
    trainWorker.onmessage = (e) => {
      const d = e.data || {};
      if (d.ready) { trainStatus('воркер готов'); return; }
      if (d.progress != null) trainStatus(`${d.phase}… ${Math.round(d.progress * 100)}%`);
      if (d.error) { console.warn('[train]', d.error); showToast('Ошибка обучения: ' + d.error, 'error'); }
      if (d.weights) applyWeights(d.weights);
      if (d.done) { trainStatus(`готово · обновлено ходов: ${d.ups ?? 0}`); showToast('Веса оценки обучены'); }
    };
    trainWorker.onerror = (e) => { console.warn('[train] worker error:', e); showToast('Воркер обучения не запустился', 'error'); };
  } catch (e) { console.warn('[train] init:', e); trainWorker = null; }
  return trainWorker;
}
$('#train-run')?.addEventListener('click', () => {
  const g = sampleGames(1000);
  if (!g.length) { showToast('Библиотека пуста', 'error'); return; }
  const w = ensureTrain(); if (!w) return;
  trainStatus('старт…');
  w.postMessage({ cmd: 'learn', games: g, weights: curWeights, eta: 0.02 });
});
$('#train-self')?.addEventListener('click', () => {
  const w = ensureTrain(); if (!w) return;
  trainStatus('самоигра… 0%');
  w.postMessage({ cmd: 'self', n: 50, weights: curWeights, eta: 0.01 });
});
$('#train-pause')?.addEventListener('click', () => { trainWorker?.postMessage({ cmd: 'pause' }); trainStatus('пауза'); });
$('#train-reset')?.addEventListener('click', () => { applyWeights(null); trainStatus('веса: JS 0.4.1'); });
$('#train-export')?.addEventListener('click', async () => { try { if (await downloadText('checkers-weights.json', JSON.stringify({ app: 'ru-checkers-weights', weights: curWeights }), 'application/json')) showToast('Веса выгружены в файл'); } catch (err) { showToast(err.message, 'error'); } });
$('#train-import')?.addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try { const w=JSON.parse(await f.text()).weights || null; const ai=await import('./ai.js'); ai.normalizeWeights(w); applyWeights(w); showToast('Веса загружены'); }
  catch { showToast('Файл весов не читается', 'error'); }
});

/* ── запуск ── */
(function boot() {
  let prefs = loadPrefs();
  if (prefs.orientFix !== 2) prefs = savePrefs({ flipped: false, orientFix: 3 });
  if (THEME_IDS.includes(prefs.theme)) document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.dataset.board = BOARD_IDS.includes(prefs.board) ? prefs.board : 'classic';

  // Legacy RTB2 остаются доступны для сохранения/экспериментального расчёта.
  fetch('data/manifest.json', { cache: 'no-store' }).then((r) => r.ok ? r.json() : {}).then(async (man) => {
    await ensureAi();
    // По умолчанию используем выпущенную стратегическую оценку JS 0.4.1;
    // старые веса применяются только при явном импорте/обучении.
    tbStatus($('#tb-bundled4') ? 'Проверенная база 1–3 фигур встроена; 4 фигуры — по кнопке' : 'Проверенная база 1–3 фигур встроена; для 4 фигур импортируйте JSTBD201');
    for (const f of (man.tb || [])) {
      const k = Number(/tb-(\d+)\.bin/.exec(f)?.[1] || 0);
      if (!k || k > 4) continue;
      try { const r = await fetch('data/' + f); if (r.ok && !tbBlobs.has(k)) tbBlobs.set(k, await r.blob()); } catch {}
    }
  }).catch(() => {});
  

  idbSeedIfEmpty();
  bindThemePickers();
  initSettings();
  wireColumnTabs();
  applyLayout();
  initOpeningsUI({ history });
  setCaptureSep(':');
  sync();
  syncMetaPanel();
  updateThemeMenu();
  updateBoardMenu();
  initLibraryUI({ history });
  initGamesDBUI({ history, loadPdn: (text) => { if (mode === 'setup') exitSetup(); loadPDNText(text); } });
})();
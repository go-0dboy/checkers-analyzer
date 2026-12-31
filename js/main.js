/**
 * @module main
 * Точка входа и оркестратор: режимы (analyze/setup), состояние UI,
 * синхронизация панелей, маршрутизация меню/клавиатуры, раскладка колонок
 * (вкладки + сворачивание в рейки + компактный режим).
 */
 
import {
  WHITE, BLACK, opposite,
  initialState, createState, cloneState,
  getLegalMoves, getMovesForPiece,
  getGameStatus, hasMandatoryCapture,
  colorOf, isKingPiece, pieceChar, moveToString, isDarkSquare,
  sepForGameType, setCaptureSep, stateToFEN, SIZE, rankOf, fenToState
} from './rules.js';
import { BoardUI } from './board.js';
import { diagonalFlick, resolveSwipeTarget } from './gesture.js';
import { GameHistory } from './history.js';
import { parsePDN, generatePDN, formatDate, detectResult } from './pdn.js';
import {splitPDNGames} from './pdn-stream.js';
import {
  pickAndReadFile, copyTextToClipboard, readTextFromClipboard,
  suggestFilename, loadPrefs, savePrefs, saveFileWithPicker
} from './storage.js';
import { THEME_IDS, BOARD_IDS, bindThemePickers, updateThemeMenu, updateBoardMenu, closeThemeMenu, closeBoardMenu } from './themes.js';
import { showToast } from './toast.js';
import { saveSetupImage } from './export.js';
import { confirmDialog, bindChoiceFields } from './dialogs.js';
import { initLibraryUI, getLibraryStats } from './library.js';
import { initSettings, getPanelPrefs, getOrderPrefs, getAutoPrefs } from './settings.js';
import { initOpeningsUI, getOpeningBook, whenOpeningBookReady } from './openings.js';
import {initializeEngineBook,loadedEngineBook} from './engine-book.js';
import { initArchiveUI } from './archive-ui.js';
import { initGamesDBUI, addCurrentToDb, getGamesDbStats } from './gamesdb.js';
import { analysisPrefs } from './analysis-options.js';
import { LruCache, analysisKey, gradeKey, positionKey, optionKey, mainLine } from './analysis-cache.js';
import { whiteShare, QUALITY, recommendedArrowPlan, BEST_ARROW_COLOR, PLAYED_ARROW_COLOR } from './move-quality.js';
import { gradeFromAnalysis } from './ai.js';
import {formatOutcome,mergeAnalysisEvidence,scoreWithFact} from './review-facts.js';
import { initGameReview,continuationHTML } from './game-review.js';
import {BotGame,botTurn,playingStatus,lastMainNode,childTowardTip,validMode} from './bot-game.js';
import {clearReviewCache} from './idb.js';
import {encodeSession,readSession,saveSession,nodePath,resolvePath} from './working-session.js';
import { initMasterUI } from './master-ui.js';
import { normalizedMove } from './master-index.js';
import {rdgRequest} from './rdg-library-service.js';

const $ = (sel) => document.querySelector(sel);
bindChoiceFields();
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
let mode = 'analyze',arrowSource='analysis',previousAnalyzeTab=null,previousPlayTab=null;
let playTip=null,playCommitting=false,playOwnGame=false;
let reviewUI=null,masterUI=null,libraryUI=null,archiveUI=null;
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
let setupTap=null;
let sessionReady=false,sessionErrorShown=false;
function checkpoint(){
 if(!sessionReady)return;
 try{saveSession(encodeSession(history,gameHeaders,{mode,botMode:botGame.mode,tip:playTip?nodePath(playTip):null,ownGame:playOwnGame,tab:$('#side-right').dataset.activeTab,previousPlayTab,previousAnalyzeTab,setup:mode==='setup'?{board:setupBoard,turn:setupTurn,tool:activeTool,headersSnapshot}:null}),e=>{if(!sessionErrorShown){sessionErrorShown=true;showToast('Не удалось сохранить черновик. Сохраните PDN в файл.','error',5000);}});}catch(e){if(!sessionErrorShown){sessionErrorShown=true;showToast('Не удалось сохранить черновик: '+e.message,'error');}}
}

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
const botGame=new BotGame({
 node:()=>history.current,root:()=>history.root,tip:()=>playTip,options:()=>analysisPrefs(loadPrefs()),
 onMove:move=>commitMove(move,true),
 onStatus:({text,percent,paused})=>{
   const label=$('#bot-status');if(label.textContent!==text)label.textContent=text;
   $('#bot-progress').value=percent;
   const button=$('#bot-pause'),browsing=mode==='play'&&playTip!==history.current;
   const name=paused?(browsing?'Продолжить отсюда':'Продолжить'):'Пауза';
   // A finished live game must not prevent resuming earlier nonterminal nodes.
   button.disabled=!!(mode==='play'&&playingStatus(history.current).over);
   if(button.getAttribute('aria-label')!==name){
     button.setAttribute('aria-label',name);button.title=name;
     button.innerHTML=paused?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m8 5 12 7-12 7z"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5v14M15 5v14"/></svg>';
     if(mode==='play')renderAnalyze();
   }
 }
});
const currentStatus=()=>mode==='play'?playingStatus(history.current):getGameStatus(history.currentState);
history.onChange = () => { if(mode==='play'&&playCommitting)playTip=history.current; selected = null; activeHints = null; pending = null; sync(); };

function sync() {
  setupTap=null;
  boardUI.cancelGesture();
  stopAutoCapture(); stopAutoStart();
  applyModeVisibility();
  if (mode === 'setup') { syncSetup(); drawAiArrow(); checkpoint();return; }
  const state = history.currentState;
  const status = currentStatus();
  if(mode==='analyze'&&status.over&&history.current===lastMainNode(history.root)&&(!gameHeaders.Result||gameHeaders.Result==='*')){gameHeaders.Result=status.winner==='w'?'1-0':status.winner==='b'?'0-1':'1/2-1/2';syncMetaPanel();}
  if(mode==='play'&&playTip===history.current&&status.over){
    const result=status.winner==='w'?'1-0':status.winner==='b'?'0-1':'1/2-1/2';
    // An unfinished imported main line can be completed by the bot, too.
    // Never replace a recorded result or attribute a side-variation result
    // to the original game. Use history-aware status (including repetition).
    if(playTip===lastMainNode(history.root)&&(!gameHeaders.Result||gameHeaders.Result==='*'||gameHeaders.Result===result)){
      if(gameHeaders.Result!==result){gameHeaders.Result=result;syncMetaPanel();}
    }else if(history.current.move){
      const comment='Игра с ботом: '+result+' ('+status.reason+')';
      if(!history.current.commentsAfter.includes(comment)){history.current.commentsAfter.push(comment);history.render();}
    }
  }
  selected = null; activeHints = null; pending = null;
  renderAnalyze(history.lastMove);
  drawAiArrow();
  syncNav(); syncPlayerBars(); updateAnnButtons();
  document.dispatchEvent(new CustomEvent('app:sync'));
  $('#board').classList.toggle('game-over', status.over);
  reviewUI?.navigate();
  scheduleAnalysis();
  if(mode==='play'){botGame.update();maybeAutoStart();}
  checkpoint();
}
function renderAnalyze(lastMove = history.lastMove) {
  const state = history.currentState;
  const status = currentStatus();
  const legal = status.over || mode==='play'&&!botGame.canHuman() ? [] : getLegalMoves(state);
  const quietTargets=new Map();
  for(const m of legal)if(!m.isCapture&&['w','b'].includes(state.board[m.from])){
    if(!quietTargets.has(m.from))quietTargets.set(m.from,[]);
    quietTargets.get(m.from).push(m.to);
  }
  boardUI.render(state, { lastMove, selected, hints: activeHints, movable: new Set(legal.map((m) => m.from)), quietMen:new Set(quietTargets.keys()),quietTargets });
}
function syncNav() {
  const inSetup = mode === 'setup';
  $('#btn-new').disabled = inSetup || (history.isEmpty && stateToFEN(history.currentState) === stateToFEN(initialState()));
  $('#btn-start').disabled = inSetup || !history.canBack;
  $('#btn-prev').disabled = inSetup || !history.canBack;
  $('#btn-next').disabled = inSetup || !history.canForward;
  $('#btn-end').disabled = inSetup || (mode==='play' ? history.current===playTip : !history.canForward);
  const atRoot = history.current === history.root;
  const cbtn = $('#btn-comment'); if (cbtn) cbtn.disabled = inSetup || atRoot;
  const dbtn = $('#btn-delete-move'); if (dbtn) dbtn.disabled = inSetup || atRoot || mode==='play';
}

/* ── видимость и раскладка (вкладки, рейки, компакт) ── */
const SIDE_FOR = {
  'setup-meta-panel': 'setupTags',
  'meta-panel': 'meta',
  'notation-panel': 'notation',
  'openings-panel': 'openings',
  'library-panel': 'library',
  'gamesdb-panel': 'gamesdb',
  'archive-panel': 'archive',
  'analysis-panel': 'analysis',
  'review-panel': 'review',
};

const TAB_LABELS = { meta: 'Партия', notation: 'Нотация', library: 'Библиотека', openings: 'Дебюты', gamesdb: 'База', archive: 'Архив', analysis: 'Анализ', review: 'Разбор', setupTags: 'Теги' };

const TAB_ICON = {
  notation: '<path d="M5 5h14v14H5zM8 9h8M8 12h8M8 15h5"/>',
  library: '<path d="M3 5h4v14H3zM9 5h4v14H9zM15 6l3-1 4 13-4 1z"/>',
  openings: '<path d="M3 6h6l3 3 3-3h6v12h-6l-3 3-3-3H3zM12 9v12"/>',
  gamesdb: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0"/>',
  archive: '<path d="M3 4h18v5H3zM5 9v11h14V9M9 13h6"/>',
  analysis: '<path d="M3 20h18M5 16l5-7 4 4 6-9M15 4h5v5"/>',
  review: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M8 10.5l2 2 3-4"/>',
  setupTags: '<path d="M3 12.5 11 4h8l2 2v8l-8.5 7.5z"/><circle cx="16.5" cy="8.5" r="1"/>',
  meta: '<path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h4"/>'
};
const tabIcon = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+TAB_ICON[key]+'</svg>';


function applyModeVisibility() {
  const setup = mode === 'setup', play=mode==='play';
  const show = getPanelPrefs();
  const vis = {
    'setup-meta-panel': setup && show.setupTags,
    'meta-panel': !setup && !play && show.meta,
    'notation-panel': play || !setup && show.notation,
    'library-panel': !setup && !play && show.library,
    'openings-panel': !setup && !play && show.openings,
    'gamesdb-panel': !setup && !play && show.gamesdb,
    'archive-panel': !setup && !play && show.archive,
    'analysis-panel': !setup && !play && show.analysis !== false,
    'review-panel': !setup && !play && show.review !== false,
  };
  for (const [id, v] of Object.entries(vis)) {
    const el = document.getElementById(id); if (!el) continue;
    el.dataset.forceHidden = v ? '' : '1';
    // hidden у видимых панелей выставляет applyLayout (вкладки);
    // скрытые здесь прячем сразу, чтобы не мелькали до раскладки.
    if (!v) el.hidden = true;
  }
  $('#setup-panel').hidden = !setup;
  $('#setup-tools').hidden = !setup;
  $('#setup-fen-bar').hidden = !show.setupFen;
  $('#player-top').hidden = setup || !show.players;
  $('#player-bottom').hidden = setup || !show.players;
  $('#controls').hidden = setup;
  $('#bot-controls').hidden=!play;
  document.body.classList.add('compact');
  document.body.classList.toggle('no-coordinates',loadPrefs().showCoordinates===false);
  $('#mode-title').textContent=setup?'Расстановка позиции':play?'Игра с ботом':'Анализ партии';
  document.body.classList.toggle('setup-mode',setup);
  document.body.classList.toggle('play-mode',play);
  document.body.classList.toggle('players-visible',!setup&&show.players);
  applyLayout();
}

function applyLayout() {
  const col = $('#side-right'), bar = $('#bottom-tabs');
  const order = getOrderPrefs();
  const orderVal = key => (key === 'setupTags' ? order.setup[key] : order.analyze[key]) ?? 0;
  const list = Object.entries(SIDE_FOR).map(([id,key])=>({id,key,el:document.getElementById(id)}))
    .filter(x=>x.el&&x.el.dataset.forceHidden!=='1').sort((a,b)=>orderVal(a.key)-orderVal(b.key));
  let active=col.dataset.activeTab;
  if(!list.some(x=>x.id===active))active=list[0]?.id||'';
  col.dataset.activeTab=active;
  col.hidden=!list.length;
  const sig=list.map(x=>x.id).join(',');
  // Rebuild only when visibility/order changes, not on moves or progress.
  if(bar.dataset.sig!==sig){
    bar.dataset.sig=sig;
    $('#bottom-nav').classList.toggle('has-archive',list.some(x=>x.key==='archive'));
    bar.innerHTML=list.map(x=>`<button class="bottom-item bottom-tab" role="tab" id="tab-${x.id}" data-tab="${x.id}" aria-controls="${x.id}" aria-label="${TAB_LABELS[x.key]}" title="${TAB_LABELS[x.key]}">${tabIcon(x.key)}<span class="bottom-label">${TAB_LABELS[x.key]}</span></button>`).join('');
  }
  for(const item of list){
    const selected=item.id===active,tab=bar.querySelector(`[data-tab="${item.id}"]`);
    tab.classList.toggle('active',selected);
    tab.setAttribute('aria-selected',String(selected));
    item.el.setAttribute('role','tabpanel');
    item.el.setAttribute('aria-labelledby',tab.id);
    item.el.hidden=!selected;
  }
  updateReviewBlocking();
}

function updateReviewBlocking(){
 const blocked=!!reviewUI?.busy;
 for(const tab of document.querySelectorAll('[data-tab="analysis-panel"]')){
   tab.classList.toggle('review-blocked',blocked);
   if(blocked)tab.setAttribute('aria-disabled','true');else tab.removeAttribute('aria-disabled');
 }
}
function blockAnalysis(id){
 if(id==='analysis-panel'&&reviewUI?.busy){showToast('Идёт разбор партии');return true;}
 return false;
}
function openPanel(id){
 if(blockAnalysis(id))return;
 if(id==='review-panel'||id==='analysis-panel')arrowSource=id==='review-panel'?'review':'analysis';
 const key=SIDE_FOR[id],prefs=loadPrefs(),panel=document.getElementById(id);
 if(!panel||!key)return;
 if(getPanelPrefs()[key]===false){savePrefs({panels:{...prefs.panels,[key]:true}});applyModeVisibility();}
 if(panel.dataset.forceHidden==='1')return;
 $('#side-right').dataset.activeTab=id;applyLayout();
 document.dispatchEvent(new CustomEvent('app:sync'));scheduleAnalysis();checkpoint();
 if(id==='review-panel')reviewUI?.open();
 drawAiArrow();
}
function wireBottomTabs(){
 $('#bottom-tabs').addEventListener('click',e=>{
   const t=e.target.closest('[data-tab]');
   if(t)openPanel(t.dataset.tab);
 });
}

/* ── плашки игроков (имена/турнир/счёт из тегов) ── */
function syncPlayerBars() {
  const inSetup = mode === 'setup';
  const state = inSetup ? { board: setupBoard, turn: setupTurn, plies: 0 } : history.currentState;
  const rootState = history.root.state;
  const status = inSetup ? { over: false, winner: null, reason: null } : currentStatus();
  const mustCapture = !inSetup && !status.over && hasMandatoryCapture(state);
  const topColor = boardUI.flipped ? WHITE : BLACK, botColor = opposite(topColor);
  configureBar($('#player-top'), topColor, state, rootState, { over: status.over, winner: status.winner, reason: status.reason, active: !inSetup && !status.over && state.turn === topColor, mustCapture: mustCapture && state.turn === topColor });
  configureBar($('#player-bottom'), botColor, state, rootState, { over: status.over, winner: status.winner, reason: status.reason, active: !inSetup && !status.over && state.turn === botColor, mustCapture: mustCapture && state.turn === botColor });
}

function configureBar(barEl, color, state, rootState, ctx) {
  barEl.querySelector('.player-disc').className = 'player-disc ' + (color === WHITE ? 'disc-white' : 'disc-black');
  const nm = color === WHITE ? gameHeaders.White : gameHeaders.Black;
  barEl.querySelector('.player-name').textContent = mode==='play'?(botTurn(botGame.mode,color)?'Бот':'Человек')+' · '+(color===WHITE?'Белые':'Чёрные'):isReal(nm) ? nm : (color === WHITE ? 'Белые' : 'Чёрные');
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
    const result=mode==='play'&&ctx.over?(ctx.winner==='w'?'1-0':ctx.winner==='b'?'0-1':'1/2-1/2'):gameHeaders.Result;
    res.textContent = txt + (txt && isReal(result) && result !== '*' ? ' ' + result : '');
    res.className = 'player-result' + (txt === 'Победа' ? ' win' : txt === 'Ничья' ? ' draw' : '');
    res.title = ctx.over && ctx.reason ? ctx.reason : '';
  }
}

/* ── ввод на доске ── */
boardUI.on('squareclick', ({ sq }) => { if (mode === 'setup') { paintSetup(sq); return; } handleSquareClick(sq); });
boardUI.on('dragdrop', gesture => {
  const {from,to}=gesture;
  if(mode==='setup'){
    const target=to!==null&&to!==from&&isDarkSquare(to)?to:diagonalFlick(gesture,{max:.95,ratio:.65,min:.30});
    if(target!==null)moveSetupPiece(from,target);
    return;
  }
  handleDragDrop(from,to,gesture);
});
function handleSquareClick(sq) {
  if(mode==='play'&&!botGame.canHuman())return;
  stopAutoStart();
  const state = history.currentState;
  if (currentStatus().over) return;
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
function handleDragDrop(from, to, gesture) {
  if(mode==='play'&&!botGame.canHuman())return;
  stopAutoStart();
  if(currentStatus().over)return;
  if (pending) {
    if (from === pending.current) { if(gesture)to=resolveSwipeTarget(gesture,pending.nextSteps.map(s=>s.to));const step = pending.nextSteps.find((s) => s.to === to); if (step) { stopAutoCapture();performJumpStep(step);maybeAutoCapture();return; } }
    renderPending(); return;
  }
  const state = history.currentState;
  const available=getMovesForPiece(state,from);
  if(gesture){
    const targets=available.flatMap(m=>m.isCapture?[m.to,m.path[1]]:[m.to]);
    const quietMan=!available[0]?.isCapture&&['w','b'].includes(state.board[from]);
    to=resolveSwipeTarget(gesture,targets,{quietMan});
  }
  const moves=available.filter(m=>m.to===to);
  if(moves.length===1){commitMove(moves[0]);return;}
  if(available[0]?.isCapture&&(moves.length>1||available.some(m=>m.path[1]===to))){
    startCaptureSequence(from);
    const step=pending?.nextSteps.find(s=>s.to===to);
    if(step)performJumpStep(step);else showToast('Выберите маршрут взятия');
    maybeAutoCapture();return;
  }
  selected=null;activeHints=null;renderAnalyze();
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
  const k=pending.path.length;
  const steps=new Map();
  for(const m of pending.allowedMoves){
    if(m.path.length<=k||!pending.path.every((sq,i)=>sq===m.path[i]))continue;
    const to=m.path[k],captured=m.captures[k-1];
    const king=pending.king||(pending.midState.turn===WHITE?rankOf(to)===7:rankOf(to)===0);
    steps.set(to,{to,captured,king});
  }
  return [...steps.values()];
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
  const move = pending.allowedMoves.find(m=>m.path.join(',')===key);
  pending=null;
  if(!move){showToast('Маршрут не подтверждён движком','error');sync();return;}
  commitMove(move);
}
const pickMove = (moves) => moves[0];

/* ── автоход и автобой ── */
const autoDelay = () => getAutoPrefs().delay;
let autoTimer = null;
function stopAutoCapture() { if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; } }
function autoInputAllowed(){
  return !document.hidden&&!settingsOpen&&(mode==='analyze'||mode==='play'&&botGame.canHuman())&&!currentStatus().over;
}
function maybeAutoCapture() {
  stopAutoCapture();
  if(!autoInputAllowed()||!getAutoPrefs().capture||!pending||pending.nextSteps.length!==1)return;
  const route=pending,step=route.nextSteps[0],node=history.current;
  autoTimer=setTimeout(()=>{
    autoTimer=null;
    if(history.current!==node||pending!==route||!autoInputAllowed()||!getAutoPrefs().capture||route.nextSteps.length!==1||route.nextSteps[0]!==step)return;
    if(boardUI.gesturing){maybeAutoCapture();return;}
    performJumpStep(step);maybeAutoCapture();
  },autoDelay());
}
function flashCapture(idx) {
  const el = document.querySelector(`#board .square[data-sq="${idx}"]`);
  if (!el) return;
  el.classList.add('cap-flash');
  setTimeout(() => el.classList.remove('cap-flash'), autoDelay() + 80);
}
let autoStartTimer = null;
function stopAutoStart() { if (autoStartTimer) { clearTimeout(autoStartTimer); autoStartTimer = null; } }
function canAutoStart(){
  // Start only for a live human turn (never a bot turn, browsing, or pause).
  return autoInputAllowed()&&(mode!=='play'||botGame.atEnd&&!botGame.paused);
}
function forcedCaptureStart(moves){
  if(!moves.length||!moves[0].isCapture)return null;
  const from=moves[0].from,to=moves[0].path[1];
  return moves.every(m=>m.isCapture&&m.from===from&&m.path[1]===to)?{from,to}:null;
}
function maybeAutoStart() {
  stopAutoStart();
  if(!getAutoPrefs().capture||pending||!canAutoStart())return;
  const node=history.current,first=forcedCaptureStart(getLegalMoves(node.state));
  if(!first)return;
  autoStartTimer=setTimeout(()=>{
    autoStartTimer=null;
    if(history.current!==node||pending||!getAutoPrefs().capture||!canAutoStart())return;
    if(boardUI.gesturing){maybeAutoStart();return;}
    const now=forcedCaptureStart(getLegalMoves(node.state));
    if(!now||now.from!==first.from||now.to!==first.to)return;
    startCaptureSequence(first.from);
    // Start the first forced jump after the configured delay, then
    // execute forced steps only, stopping at the first actual choice.
    const step=pending?.nextSteps.length===1?pending.nextSteps[0]:null;
    if(step){performJumpStep(step);maybeAutoCapture();}
  },autoDelay());
}
function commitMove(move,fromBot=false) {
 if(currentStatus().over)return;
 if(mode==='play'){
   if(fromBot){if(!botGame.atEnd||botGame.paused||!botTurn(botGame.mode,history.currentState.turn))return;}
   else if(!botGame.prepareHumanMove())return;
 }
 selected=null;activeHints=null;
 playCommitting=mode==='play';
 try{history.addMove(move);}finally{playCommitting=false;}
 if(mode==='analyze')maybeAutoStart();
}
function renderPending() {
  const display = cloneState(pending.midState);
  for (const c of pending.captures) display.board[c] = null;
  const last = pending.path.length > 1 ? { from: pending.path[pending.path.length - 2], to: pending.current } : history.lastMove;
  boardUI.render(display, { lastMove: last, selected: pending.current, hints: pending.nextSteps.map((s) => ({ to: s.to, isCapture: true })), movable: new Set([pending.current]) });
}

/* ── расстановка позиции ── */
function enterSetup() {
  if(mode==='setup')return;
  if(mode==='play')leavePlay(false);
  previousAnalyzeTab=$('#side-right').dataset.activeTab;
  clearTimeout(aiTimer);aiSeq++;stopSearch();lastAi.result=null;lastAi.grade=null;drawAiArrow();
  mode = 'setup';
  setupTap=null;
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
  window.scrollTo(0,0);sync();
}

function exitSetup() { mode = 'analyze'; boardUI.setSetupMode(false); if(previousAnalyzeTab){$('#side-right').dataset.activeTab=previousAnalyzeTab;previousAnalyzeTab=null;}window.scrollTo(0,0);sync(); syncMetaPanel(); }
function syncSetup() { renderSetupBoard(); renderSetupMetaPreview(); $('#board').classList.remove('game-over');checkpoint(); }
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
  if(!isDarkSquare(sq)){setupTap=null;return;}
  const now=performance.now();
  if(setupTap?.sq===sq&&now-setupTap.at<=350){
    setupTap=null;setupBoard[sq]=null;syncSetup();return;
  }
  setupTap={sq,at:now};
  let tool=activeTool;
  if(tool==='w'&&rankOf(sq)===SIZE-1)tool='W';
  else if(tool==='b'&&rankOf(sq)===0)tool='B';
  setupBoard[sq]=tool;syncSetup();
}
function moveSetupPiece(from,to) {
  setupTap=null;
  if (!isDarkSquare(to) || !setupBoard[from] || setupBoard[to]) return;
  let piece=setupBoard[from];
  if(piece==='w'&&rankOf(to)===SIZE-1)piece='W';
  else if(piece==='b'&&rankOf(to)===0)piece='B';
  setupBoard[from]=null;setupBoard[to]=piece;syncSetup();
}
document.querySelectorAll('.tool[data-tool]').forEach(btn=>{
  btn.addEventListener('click',()=>{
    setupTap=null;activeTool=btn.dataset.tool;
    document.querySelectorAll('.tool[data-tool]').forEach(b=>b.classList.toggle('active',b===btn));
  });
});
$('#btn-setup-clear').addEventListener('click',()=>{setupTap=null;setupBoard=new Array(64).fill(null);syncSetup();});
document.querySelectorAll('[data-turn-choice]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setupTap=null;setupTurn = btn.dataset.turnChoice;
    document.querySelectorAll('[data-turn-choice]').forEach((b) => b.classList.toggle('active', b === btn));
    syncSetup();
  });
});
$('#btn-setup-initial').addEventListener('click', () => { setupTap=null;setupBoard = initialState().board.slice(); syncSetup(); });
$('#btn-setup-svg').addEventListener('click', saveSetupImage);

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
  setupTap=null;
  let text = null;
  try { text = await readTextFromClipboard(); } catch { text = null; }
  text = (text || '').trim();
  if (text && applyFenText(text)) return; // валидный FEN — применён
  openPasteModal(text, 'fen'); // иначе — окно вставки/правки (доска не тронута)
}

$('#btn-setup-cancel').addEventListener('click', () => { gameHeaders = headersSnapshot ? { ...headersSnapshot } : {}; exitSetup(); });
async function applySetupPosition(){
  const hasWhite = setupBoard.some((p) => p && colorOf(p) === WHITE);
  const hasBlack = setupBoard.some((p) => p && colorOf(p) === BLACK);
  if (!hasWhite || !hasBlack) { showToast('На доске нужны шашки обоих цветов', 'error'); return false; }
  if(['w','b'].some(c=>setupBoard.filter(p=>p&&colorOf(p)===c).length>12)){showToast('У каждого цвета не более 12 шашек','error');return false;}
  const changed=setupTurn!==history.currentState.turn||setupBoard.some((p,i)=>p!==history.currentState.board[i]);
  if(changed&&!await confirmReplacement('новой расстановки','Применить новую позицию?'))return false;
  collectSetupMetaFields();
  if(changed){gameHeaders.Result='*';delete gameHeaders.XRecovered;history.reset(createState(setupBoard,setupTurn));}
  exitSetup();
  showToast(`Позиция применена — ход ${setupTurn === WHITE ? 'белых' : 'чёрных'}`);
  return true;
}
$('#btn-setup-apply').addEventListener('click', applySetupPosition);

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
  $(`#sm-f-${name}`)?.addEventListener('input', () => { collectSetupMetaFields(); renderSetupMetaPreview();checkpoint(); });
});
$('#sm-f-result')?.addEventListener('change', () => { collectSetupMetaFields(); renderSetupMetaPreview();checkpoint(); });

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
function pdnError(message=''){const el=$('#pdn-error');el.textContent=message;el.hidden=!message;}
function openPasteModal(prefill = '', mode = 'pdn',error='') {
  pasteMode = mode;
  $('#pdn-modal-title').textContent = mode === 'fen' ? 'Загрузка FEN' : 'Загрузка PDN';
  pdnText.placeholder = mode === 'fen' ? 'W:W22,K30:B11,K4' : '[Event "…"]\n1. c3-d4 f6-g5 …';
  pdnText.setAttribute('aria-label',mode === 'fen'?'Позиция FEN':'Запись партии PDN');
  pdnText.readOnly = false; pdnText.value = prefill;$('#pdn-recover').hidden=true;pdnError(error);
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

$('#pdn-apply').addEventListener('click', async () => {
  if (pasteMode === 'fen') {
    if (applyFenText(pdnText.value)) closeModal();
    else pdnError('Некорректный FEN — проверьте строку');
    return;
  }
  try { if(await loadDirect(pdnText.value,'текста PDN'))closeModal(); } catch (err) { $('#pdn-recover').hidden=false;pdnError(err.message);showToast(err.message, 'error', 4200); }
});

$('#pdn-recover').addEventListener('click',async()=>{try{if(await loadDirect(pdnText.value,'восстановленной записи',true))closeModal();}catch(e){pdnError(e.message);showToast(e.message,'error');}});
const saveModal = $('#save-modal');
const saveVal = (name) => $(`#save-f-${name}`).value;
const setSaveVal = (name, v) => { $(`#save-f-${name}`).value = v ?? ''; };
function fillSaveFields() {
  for (const [name, key] of SAVE_FIELDS) { const v = gameHeaders[key]; setSaveVal(name, v ?? (key === 'Date' ? formatDate() : '?')); }
  const r = gameHeaders.Result ?? detectResult(history);
  const sel = $('#save-f-result'); sel.value = [...sel.options].some((o) => o.value === r) ? r : '*';
}
function collectSaveFields() { const tags={...gameHeaders};for (const [name, key] of SAVE_FIELDS) tags[key] = saveVal(name);tags.Result = $('#save-f-result').value || '*';return tags; }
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
  if(saveModal.hidden||saveModal.classList.contains('closing'))return;
  const tags=collectSaveFields(), channel=pendingSave,root=history.root;
  closeSaveModal();
  if(channel==='gdb'){if(await addCurrentToDb(tags,history)&&history.root===root){gameHeaders=tags;syncMetaPanel();checkpoint();}return;}
  gameHeaders=tags;syncMetaPanel();checkpoint();const pdn=currentPDN();
  if (channel === 'file') {
    try {
      const res = await saveFileWithPicker(suggestFilename(gameHeaders), pdn, 'application/x-draughts-pdn', { description: 'Партия PDN', extensions: ['.pdn'] });
      if (res === 'fs') showToast('Файл PDN сохранён');
      else if (res === 'download') showToast('PDN сохранён (скачивание)');
    } catch (err) { showToast(err.message, 'error'); }
  } else { try { await copyTextToClipboard(pdn); showToast('PDN скопирован в буфер обмена'); } catch (err) { showToast(err.message, 'error'); } }
}
saveModal.addEventListener('click', (e) => { if (e.target === saveModal || e.target.closest('[data-close]')) closeSaveModal(); });
$('#save-apply').addEventListener('click', applySave);

const commentModal = $('#comment-modal'), commentText = $('#comment-text');
let commentTarget = null;
history.onEditComment = ({ node, phase, index }) => openCommentModal(node, phase, index);
function openCommentModal(node, phase, index) {
  if(mode==='play')pausePlay();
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
  closeCommentModal(); history.render();checkpoint();
}
function deleteComment() {
  if (!commentTarget || commentTarget.index == null) { closeCommentModal(); return; }
  const { node, phase, index } = commentTarget;
  (phase === 'before' ? node.commentsBefore : node.commentsAfter).splice(index, 1);
  closeCommentModal(); history.render();checkpoint();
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
    updateAnnButtons();checkpoint();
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
$('#btn-delete-move').addEventListener('click', async () => {
  if (history.current === history.root||mode==='play') return;
  const node=history.current;
  const extra = history.subtreeSize(node) - 1;
  if (extra > 0) {
    const msg = `Удалить ход вместе с продолжением ветки (ещё ${extra} ${plural(extra, ['ход', 'хода', 'ходов'])})?`;
    if (!await confirmDialog({title:'Удалить ход?',message:msg,accept:'Удалить'}) || history.current!==node || mode==='play') return;
  }
  if (history.deleteCurrent()) showToast(extra > 0 ? 'Ход и продолжение ветки удалены' : 'Ход удалён');
});

/* ── загрузка/сохранение PDN ── */
function loadPDNText(text,{restore=false,parsed=null,recovered=false}={}) {
  parsed ||= parsePDN(text,{strict:!restore});
  reviewUI?.stop();
  if(mode==='play')leavePlay(false);
  if(mode==='setup')exitSetup();
  if(!restore)try{localStorage.removeItem(LEGACY_RESEARCH_GAME);}catch{}
  setCaptureSep(parsed.headers.GameType?sepForGameType(parsed.headers.GameType):':');
  gameHeaders = {...parsed.headers};
  if(parsed.result)gameHeaders.Result=parsed.result;
  if(recovered)gameHeaders.XRecovered='1';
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
function confirmReplacement(source,title=null){
 if(history.isEmpty)return Promise.resolve(true);
 return confirmDialog({title:title||'Открыть партию из '+source+'?',message:'Сохраните текущую партию перед заменой.',accept:title?'Применить':'Загрузить'});
}
async function loadSelectedGame(pdn,ply,source,parsedGame=null){
 const root=history.root;
 try{const parsed=parsedGame||parsePDN(pdn,{strict:true});
   if(!await confirmReplacement(source)||history.root!==root)return false;
   loadPDNText(pdn,{parsed});
   let node=history.root;for(let i=0;i<ply&&node.children[0];i++)node=node.children[0];
   history.goToNode(node);if(source==='библиотеки'||source==='архива')openPanel('notation-panel');return true;
 }catch(e){showToast(e.message,'error');return false;}
}
async function loadDirect(text,source,recover=false){
 const root=history.root;
 let parsed;
 try{parsed=parsePDN(text,{strict:!recover});}
 catch(e){
   if(!recover){let multi=false;try{const games=splitPDNGames(text);multi=games.length>1&&parsePDN(games[0],{strict:true}).tree.length>0;}catch{}if(multi)throw Error('В файле несколько партий. Для их загрузки откройте импорт PDN в настройках библиотеки.');}
   throw e;
 }
 if(recover&&(!parsed.tree.length||!await confirmDialog({title:'Восстановить неполную запись?',message:'Пропущено ходов: '+parsed.skipped.length+'; предупреждений: '+parsed.warnings.length+'. Она будет помечена как восстановленная и не войдёт в статистику.',accept:'Восстановить'})))return false;
 if(!await confirmReplacement(source)||history.root!==root)return false;
 loadPDNText(text,{parsed,recovered:recover});openPanel('notation-panel');return true;
}
function currentPDN() { return generatePDN(history, gameHeaders); }
// Migrate a previously backed-up R26 game once, without the research UI.
const LEGACY_RESEARCH_GAME='ru-checkers-analyzer:research-game';
function leavePlay(refresh=true){
 if(mode!=='play')return;
 botGame.stop();mode='analyze';playTip=null;playOwnGame=false;
 if(previousPlayTab){$('#side-right').dataset.activeTab=previousPlayTab;previousPlayTab=null;}
 if(refresh)sync();
}
async function startPlay(kind){
 if(!validMode(kind))return;
 if(mode==='setup'&&!await applySetupPosition())return;
 if(mode!=='play')previousPlayTab=$('#side-right').dataset.activeTab;
 reviewUI?.stop();stopLiveForReview();
 // Keep the entire tree: starting at any node, even in a variation,
 // plays a continuation from this position, never discards the game.
 playTip=history.current;playOwnGame=mode==='play'?playOwnGame:history.isEmpty;
 botGame.start(kind);mode='play';
 if(playOwnGame&&history.isEmpty){gameHeaders={...gameHeaders,White:botTurn(kind,'w')?'Бот':'Человек',Black:botTurn(kind,'b')?'Бот':'Человек',Result:'*'};}
 if(kind==='bw'&&!boardUI.flipped||kind==='wb'&&boardUI.flipped)flipBoard();
 $('#side-right').dataset.activeTab='notation-panel';
 sync();syncMetaPanel();
}
function pausePlay(){if(mode!=='play')return;boardUI.cancelGesture();stopAutoCapture();stopAutoStart();pending=null;selected=null;activeHints=null;botGame.pause();renderAnalyze();checkpoint();}
$('#bot-pause').addEventListener('click',()=>{
 if(mode!=='play')return;
 if(botGame.paused){
   if(playingStatus(history.current).over)return;
   // Rebase the active game on the selected node. The tree is not truncated;
   // GameHistory reuses an existing identical move or appends a variation.
   playTip=history.current;
   botGame.resume();
 }
 else pausePlay();
 sync();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden){pausePlay();checkpoint();if(mode==='analyze'&&!reviewUI?.busy){aiSeq++;stopSearch();}}else if(mode==='analyze')scheduleAnalysis();});
window.addEventListener('pagehide',checkpoint);

/* ── меню и команды ── */
function closeAllSubmenus() { document.querySelectorAll('.menu-group.open').forEach((g) => g.classList.remove('open')); }
function closeDrawer() { closeAllSubmenus(); $('#main-menu').classList.remove('open'); $('#menu-toggle').classList.remove('open'); $('#menu-toggle').setAttribute('aria-expanded', 'false'); }
$('#menu-toggle').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = $('#main-menu').classList.toggle('open');
  $('#menu-toggle').classList.toggle('open', open);
  $('#menu-toggle').setAttribute('aria-expanded', String(open));
  if(!open)closeAllSubmenus();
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

document.addEventListener('app:settings', () => sync());
async function runAction(action) {
  switch (action) {
    case 'analyze': if(mode==='play'){leavePlay();break;} if (mode === 'setup') {gameHeaders=headersSnapshot?{...headersSnapshot}:gameHeaders;exitSetup();} break;
    case 'setup': enterSetup(); break;
    case 'play-wb': case 'play-bw': case 'play-bb': startPlay(action.slice(5));break;
    case 'load-file': {
      if(mode==='play')pausePlay();
      let text;
      try { text = await pickAndReadFile($('#file-input')); } catch (err) { showToast(err.message, 'error'); break; }
      if (text === null) break;
      try { await loadDirect(text,'файла'); } catch (err) { showToast(err.message, 'error', 4200); openPasteModal(text,'pdn',err.message); }
      break;
    }
    case 'load-clip': {
      if(mode==='play')pausePlay();
      let text;
      try { text = await readTextFromClipboard(); } catch { showToast('Нет доступа к буферу — вставьте PDN вручную', 'error', 3600); openPasteModal(); break; }
      try { await loadDirect(text,'буфера обмена'); } catch (err) { showToast(err.message, 'error', 4200); openPasteModal(text,'pdn',err.message); }
      break;
    }
    case 'save-file': if(mode==='play')pausePlay(); pendingSave = 'file'; openSaveModal(); break;
    case 'save-clip': if(mode==='play')pausePlay(); pendingSave = 'clip'; openSaveModal(); break;
    case 'new-game':
      if (mode === 'setup') { mode = 'analyze'; boardUI.setSetupMode(false); }
      const kind=mode==='play'?botGame.mode:null;
      if(kind){botGame.stop();mode='analyze';playTip=null;playOwnGame=false;}
      gameHeaders = {}; try{localStorage.removeItem(LEGACY_RESEARCH_GAME);}catch{} setCaptureSep(':'); history.reset(initialState()); syncMetaPanel();
      if(kind)startPlay(kind);
      showToast('Новая партия — ход белых'); break;
  }
}
document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => { closeAllSubmenus(); closeDrawer(); runAction(btn.dataset.action); });
});
function navigateForward(){
 if(mode==='setup')return;
 const next=mode==='play'?childTowardTip(history.current,playTip):null;
 if(next)history.goToNode(next);else history.forward();
}
function navigateEnd(){
 if(mode==='setup')return;
 if(mode==='play'){if(playTip)history.goToNode(playTip);}else history.toEnd();
}
function navigateBack(){if(mode!=='setup')history.back();}
function navigateStart(){if(mode!=='setup')history.toStart();}
$('#btn-start').addEventListener('click',navigateStart);
$('#btn-prev').addEventListener('click',navigateBack);
$('#btn-next').addEventListener('click',navigateForward);
$('#btn-end').addEventListener('click',navigateEnd);

function flipBoard() {
  boardUI.cancelGesture();
  boardUI.toggleFlip(); // синхронно перерисовывает клетки и data-sq
  savePrefs({ flipped: boardUI.flipped });
  syncPlayerBars();
  drawAiArrow(); // стрелка перерисовывается под новую ориентацию
}

$('#btn-flip').addEventListener('click', flipBoard);
$('#btn-new').addEventListener('click', async () => {
  if($('#btn-new').disabled)return;
  if(mode==='play')pausePlay();
  const root=history.root;
  if (!history.isEmpty && !await confirmDialog({title:'Начать новую партию?',message:'Текущие ходы будут сброшены. Сохраните партию перед заменой.',accept:'Начать'})) return;
  if(history.root===root)runAction('new-game');
});
window.addEventListener('keydown', (e) => {
  if(document.querySelector('.modal-backdrop:not([hidden])') && !(!modal.hidden || !saveModal.hidden || !commentModal.hidden))return;
  if (!modal.hidden || !saveModal.hidden || !commentModal.hidden) { if (e.key === 'Escape') { closeModal(); closeSaveModal(); closeCommentModal(); } return; }
  if (e.target.closest('textarea, input')) return;
  switch (e.key) {
    case 'ArrowLeft': e.preventDefault(); navigateBack(); break;
    case 'ArrowRight': e.preventDefault(); navigateForward(); break;
    case 'Home': navigateStart(); break;
    case 'End': navigateEnd(); break;
    case 'f': case 'F': case 'а': case 'А': flipBoard(); break;
  }
});

/* ── ИИ-анализ (локальный движок в воркере, устойчивый к ошибкам) ── */
let aiWorker=null,aiSeq=0,aiTimer=null,pendingFen=null,aiPending=0;
let cancelTimer=null,cancelSeq=0,jobTimer=null,activeJob=null,settingsOpen=false;
let workerReady=false;
const lastAi={result:null,grade:null,book:[],stats:[],masters:[]};
const positionCache=new LruCache(1200),previewCache=new LruCache(1200),gradeCache=new LruCache(1200);
let pendingKeys=null,lastOptionKey=null,lastEvalModel=null;
function showProgress(percent=0,nodes=0,phase='analysis'){
 const box=$('#analysis-body');if(!box)return;
 let bar=box.querySelector('.analysis-progress');
 if(!bar){
   box.innerHTML='<div class="analysis-progress"><div class="analysis-progress-head"><span>Анализ позиции</span><span data-progress-percent>0%</span></div><div class="analysis-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="analysis-progress-fill"></div><span data-progress-nodes>0 узл.</span></div></div>';
   bar=box.firstElementChild;
 }
 bar.querySelector('[data-progress-percent]').textContent=percent+'%';
 bar.querySelector('[data-progress-nodes]').textContent=nodes.toLocaleString()+' узл.';
 bar.querySelector('.analysis-progress-fill').style.width=percent+'%';
 bar.querySelector('.analysis-progress-track').setAttribute('aria-valuenow',percent);
}
function clearWorker(){
 clearTimeout(cancelTimer);clearTimeout(jobTimer);cancelTimer=null;jobTimer=null;
 aiWorker?.terminate();aiWorker=null;workerReady=false;aiPending=0;
}
function stopLiveForReview(){
 clearTimeout(aiTimer);aiSeq++;activeJob=null;clearWorker();pendingKeys=null;
}
function retryActive(why){
 const queued=activeJob;clearWorker();
 if(!queued||queued.id!==aiSeq)return;
 activeJob=null;
 if(queued.attempt>=1){
   $('#analysis-body').textContent='Анализ прерван: '+why+'. Выберите позицию для повторной попытки.';return;
 }
 doAnalysis(queued.id,queued.job,queued.attempt+1);
}
function watchJob(){
 clearTimeout(jobTimer);
 if(!activeJob||aiPending===0)return;
 jobTimer=setTimeout(()=>retryActive('движок не отвечает'),workerReady?4000:15000);
}
function stopSearch(){
 clearTimeout(aiTimer);clearTimeout(jobTimer);jobTimer=null;
 activeJob=null;
 if(!aiWorker||aiPending===0)return;
 aiPending=0;
 const n=++cancelSeq,w=aiWorker;
 clearTimeout(cancelTimer);
 w.postMessage({type:'cancel',cancelId:n});
 // A root search is synchronous inside the engine. If it hasn't reached
 // a cooperative yield, kill only this stale worker rather than queue behind it.
 cancelTimer=setTimeout(()=>{if(aiWorker===w&&n===cancelSeq){const next=activeJob;clearWorker();if(next&&next.id===aiSeq)doAnalysis(next.id,next.job,next.attempt);}},350);
}
function ensureAi(){
 if(aiWorker!==null)return aiWorker;
 try{
   const w=new Worker('js/ai-worker.js',{type:'module'});aiWorker=w;
   w.onmessage=e=>{if(aiWorker===w)onAi(e);};
   w.onerror=()=>{if(aiWorker===w)retryActive('ошибка воркера');};
   document.dispatchEvent(new CustomEvent('ai-ready'));
 }catch{aiWorker=null;}
 return aiWorker;
}
$('#clear-review-cache')?.addEventListener('click',async()=>{
 if(!await confirmDialog({title:'Очистить кеш разбора?',message:'Вычисленные отчёты будут удалены. Партии, нотация, комментарии и базы останутся.',accept:'Очистить'}))return;
 reviewUI?.stop();reviewUI?.resetForEvaluator();
 const stack=[history.root];while(stack.length){const n=stack.pop();n.reviewGrade=null;stack.push(...n.children);}history.render();
 try{await clearReviewCache();showToast('Кеш разбора очищен');}catch(e){showToast(e.message,'error');}
});
document.addEventListener('app:settings-open',()=>{if(mode==='play')pausePlay();settingsOpen=true;boardUI.cancelGesture();stopAutoStart();stopAutoCapture();aiSeq++;stopSearch();});
document.addEventListener('app:settings-close',()=>{settingsOpen=false;scheduleAnalysis();if(pending)maybeAutoCapture();else if(mode==='play')maybeAutoStart();});
function decorateGrade(g,before,move){
 if(!g)return g;
 const played=move?moveToString(move):g.playedSan;
 let grade={...g,playedSan:played};
 if(['best','good'].includes(g.type)){
   const book=getOpeningBook().get(stateToFEN(before))||[];
   const engineRows=loadedEngineBook()?.lookup(before)||[];
   if(book.some(m=>normalizedMove(m.str)===normalizedMove(played))||engineRows.some(m=>normalizedMove(m.san)===normalizedMove(played)))grade={...grade,...QUALITY.book,type:'book'};
 }
 return grade;
}
function onAi(e){
  const {id,result,grade,error,type}=e.data||{};
  if(type==='ready'){workerReady=true;watchJob();return;}
  if(type==='cancelAck'){if(e.data.cancelId===cancelSeq){clearTimeout(cancelTimer);cancelTimer=null;}return;}
  if(id!==aiSeq||pendingFen!==positionKey(history.currentState))return;
  watchJob();
  if(type==='progress'){
    if(e.data.phase==='analysis'){
      lastAi.percent=e.data.percent;
      if(!lastAi.result)showProgress(e.data.percent,e.data.nodes);
      else {const el=$('#analysis-body [data-refine]');if(el)el.textContent=' · '+e.data.percent+'%';}
    }
    return;
  }
  if(type==='partial'){
    if(result?.depth&&(!lastAi.result||!lastAi.result.exact&&result.depth>=lastAi.result.depth)){
      lastAi.result=mergeAnalysisEvidence(result,lastAi.result,history.currentState.turn==='w'?1:-1);lastAi.fen=stateToFEN(history.currentState);lastAi.position=positionKey(history.currentState);
      lastAi.refining=true;
      if(pendingKeys?.position)previewCache.set(pendingKeys.position,lastAi.result);
      renderAnalysis();
    }return;
  }
  if(error){retryActive(error);return;}
  aiPending=Math.max(0,aiPending-1);
  if(!aiPending){clearTimeout(jobTimer);activeJob=null;}
  if(result){
    const prior=lastAi.result;
    const preferPrior=prior&&(prior.exact&&!result.exact||!result.exact&&prior.depth>result.depth);
    const best=mergeAnalysisEvidence(preferPrior?prior:result,preferPrior?result:prior,history.currentState.turn==='w'?1:-1);
    lastAi.result=best;lastAi.fen=stateToFEN(history.currentState);lastAi.position=positionKey(history.currentState);lastAi.refining=false;
    if(pendingKeys?.position&&(best.depth||best.exact||best.over)){positionCache.set(pendingKeys.position,best);previewCache.delete(pendingKeys.position);}
  }
  if(grade!==undefined){
    const decorated=history.current.parent?decorateGrade(grade,history.current.parent.state,history.current.move):grade;
    lastAi.grade=decorated;
    if(pendingKeys?.grade&&decorated)gradeCache.set(pendingKeys.grade,decorated);
    if(decorated&&!reviewUI?.lookup(history.current)?.grade){history.current.reviewGrade=decorated;history.render();}
  }
  renderAnalysis();
}
function scheduleAnalysis(force=false){
  if(selectedAnalysis?.node!==history.current)selectedAnalysis=null;
  clearTimeout(aiTimer);aiSeq++;stopSearch();
  lastAi.result=null;lastAi.grade=null;lastAi.fen=null;lastAi.position=null;lastAi.book=[];lastAi.engineBook=[];lastAi.stats=[];lastAi.masters=[];lastAi.refining=false;lastAi.percent=0;drawAiArrow();
  const opts=analysisPrefs(loadPrefs());
  const ok=optionKey(opts);
  const evalChanged=lastEvalModel!==null&&lastEvalModel!==opts.evalModel;
  lastEvalModel=opts.evalModel;
  if(evalChanged){
    reviewUI?.resetForEvaluator();
    const stack=[history.root];while(stack.length){const n=stack.pop();n.reviewGrade=null;stack.push(...n.children);}
    history.render();
  }
  if(lastOptionKey!==null&&lastOptionKey!==ok)reviewUI?.deactivate();
  lastOptionKey=ok;
  if(settingsOpen)return;
  if(mode!=='analyze'||$('#analysis-panel')?.hidden||!opts.enabled){
    if($('#analysis-body'))$('#analysis-body').textContent='Анализ отключён или панель скрыта';
    return;
  }
  const state=history.currentState,parent=history.current.parent;
  const fen=stateToFEN(state),gradeOpts={...opts,timeMs:Math.min(opts.timeMs,700)};
  const pkey=analysisKey(state,opts),gkey=parent&&opts.grade?gradeKey(parent.state,state,gradeOpts):null;
  if(force){positionCache.delete(pkey);previewCache.delete(pkey);if(gkey)gradeCache.delete(gkey);reviewUI?.deactivate();}
  // A fresh standard initial position is idle until a move.
  if(!force&&history.isEmpty&&!parent&&fen===stateToFEN(initialState())&&!positionCache.has(pkey)&&!reviewUI?.lookup(history.current)?.result){
    $('#analysis-body').innerHTML='<div class="lib-empty">Сделайте первый ход.</div>';return;
  }
  if(opts.knowledge){
    try{lastAi.book=getOpeningBook().get(fen)||[];lastAi.stats=[];}catch(e){console.warn('Статистика:',e);}
    const statsId=aiSeq;
    initializeEngineBook().then(book=>{if(statsId!==aiSeq)return;lastAi.engineBook=book.lookup(state);if(lastAi.result)renderAnalysis();}).catch(()=>{});
    Promise.all([getLibraryStats(fen).catch(()=>[]),getGamesDbStats(fen).catch(()=>[])]).then(async ([base,personal])=>{
      const personalIds=[...new Set(personal.flatMap(g=>(g.records||[]).map(x=>x.id)))];
      const ids=new Set(personalIds.length?await rdgRequest('has',{ids:personalIds,passive:true}):[]),unique=[];
      for(const g of personal){
        const row={...g,w:0,d:0,l:0,unknown:0,total:0};
        for(const x of g.records||[]){if(ids.has(x.id))continue;row[x.outcome]++;row.total++;}if(row.total)unique.push(row);
      }
      if(statsId!==aiSeq)return;
      lastAi.stats=[...base,...unique];lastAi.masters=[];if(lastAi.result)renderAnalysis();
    }).catch(e=>console.warn('Статистика:',e));
  }
  const reviewed=!force?reviewUI?.lookup(history.current):null;
  const prior=positionCache.get(pkey),fromReview=reviewed?.result;
  const preview=previewCache.get(pkey);
  const choose=(a,b)=>{if(!a||!b)return a||b;const p=a.exact&&!b.exact||!b.exact&&a.depth>=b.depth;return mergeAnalysisEvidence(p?a:b,p?b:a,state.turn==='w'?1:-1);};
  const cached=choose(choose(prior,fromReview),preview);
  const finished=!!prior||!!cached&&(cached.exact||cached.over||cached.depth>=opts.depth||cached.timeMs>=opts.timeMs*.95);
  let grade=gkey?(reviewed?.grade||gradeCache.get(gkey)):null;
  if(gkey&&!grade&&!force){
    const parentResult=positionCache.get(analysisKey(parent.state,opts));
    if(parentResult){
      grade=decorateGrade(gradeFromAnalysis(parent.state,state,parentResult),parent.state,history.current.move);
      if(grade)gradeCache.set(gkey,grade);
    }
  }
  if(grade&&parent)grade=decorateGrade(grade,parent.state,history.current.move);
  if(cached){lastAi.result=cached;lastAi.fen=fen;lastAi.position=positionKey(state);lastAi.grade=grade||null;lastAi.refining=!finished;renderAnalysis();}
  if(grade){lastAi.grade=grade;history.current.reviewGrade=grade;history.render();}
  if(reviewUI?.busy){
    if(!cached)$('#analysis-body').innerHTML='<div class="analysis-empty">Выполняется разбор партии</div>';
    return;
  }
  if(finished&&(!gkey||grade))return;
  if(!cached)showProgress();
  const id=aiSeq;
  aiTimer=setTimeout(()=>doAnalysis(id,{state,parent,opts,gradeOpts,pkey,gkey,skip:finished,needGrade:!!gkey&&!grade}),60);
}
function doAnalysis(id,job,attempt=0){
  if(id!==aiSeq)return;
  const body=$('#analysis-body');if(!body||settingsOpen||mode!=='analyze'||$('#analysis-panel')?.hidden)return;
  const {state,parent,opts,gradeOpts,pkey,gkey,skip,needGrade}=job;
  pendingFen=positionKey(state);pendingKeys={position:pkey,grade:gkey};
  if(ensureAi()){
    aiPending=(skip?0:1)+(needGrade?1:0);activeJob={id,job,attempt};watchJob();
    aiWorker.postMessage({id,type:'analyze',state,opts,skipAnalysis:skip,before:needGrade?parent.state:null,gradeOpts});
  }else body.textContent='Воркер движка недоступен. Перезапустите приложение или обновите WebView.';
}


let selectedAnalysis=null;
function selectedAnalysisSan(){return selectedAnalysis?.node===history.current?selectedAnalysis.san:null;}
function renderAnalysis() {
  const body=$('#analysis-body');if(!body)return;
  const r=lastAi.result;
  if(!r){drawAiArrow();return;}
  const state=history.currentState;
  if(selectedAnalysis&&(!selectedAnalysisSan()||!r.lines?.some(l=>l.san===selectedAnalysisSan())))selectedAnalysis=null;
  const expanded=body.dataset.position===lastAi.position?new Set([...body.querySelectorAll('details[open]')].map(e=>e.dataset.pvKey)):new Set();
  const numeric=scoreWithFact(r.fact,r.scoreWhite),p=numeric/100;
  const who=r.over?(r.fact?.source==='clock'?'Ничья по счётчику':r.fact?.source==='repetition'?'Ничья: повторение позиции':('Партия окончена · '+(r.winner?'победа '+(r.winner==='w'?'белых':'чёрных'):'ничья'))):r.fact?.verified||Math.abs(r.scoreWhite)>90000?formatOutcome(r.fact,r.scoreWhite):p>.35?'лучше у белых':p<-.35?'лучше у чёрных':r.exact&&r.scoreWhite===0?'ничья':'равная борьба';
  let html=`<div class="ai-eval"><span class="ai-who">${who}</span><span class="ai-meta">${r.source==='tablebase'?'точно по базе':r.source==='terminal'?'точный результат':r.depth?'глубина '+r.depth:'статическая оценка'} · ${r.nodes.toLocaleString()} узл. · ${Math.round(r.timeMs)} мс${r.tbHits?' · БД '+r.tbHits:''}${lastAi.refining?'<span data-refine> · '+lastAi.percent+'%</span>':''}</span></div>
   <div class="position-balance" role="img" aria-label="Оценка позиции: ${esc(who)}, ${formatOutcome(r.fact,r.scoreWhite,true)}"><div class="position-white" style="width:${whiteShare(numeric)}%"></div><span class="position-white-label">Б</span><span class="ai-score">${formatOutcome(r.fact,r.scoreWhite,true)}</span><span class="position-black-label">Ч</span></div>`;

  html += `<div class="ai-lines">` + r.lines.map((l, i) => {
  const mb = (lastAi.book || []).find((b) => b.from === l.move.from && b.to === l.move.to);
  const eb=(lastAi.engineBook||[]).find(b=>normalizedMove(b.san)===normalizedMove(l.san));
  const records = [...lastAi.stats.filter(s=>normalizedMove(s.mv||'')===normalizedMove(l.san)),
    ...lastAi.masters.filter(s=>s.move===normalizedMove(l.san))];
  const ms=records.reduce((a,s)=>{for(const k of ['total','w','d','l','unknown'])a[k]+=s[k]||0;return a;},{total:0,w:0,d:0,l:0,unknown:0});
  const known=ms.w+ms.d+ms.l;
  const guarantee=l.fact?.verified&&l.fact.wdl!==null?'<span class="ai-badge stat">Подтверждено</span>':Math.abs(l.scoreWhite)>90000?'<span class="ai-badge stat">Поиск, не доказано</span>':'';
  const badges=guarantee+(mb ? `<span class="ai-badge book" title="Дебют: ${esc(mb.name)}">${esc(mb.name)}</span>` : '') +
    (eb ? `<span class="ai-badge book" title="Книга движка: ${eb.games} партий (${eb.wins}–${eb.draws}–${eb.losses}), с точки зрения ходящей стороны">Книга ${eb.games}·${Math.round((eb.wins+.5*eb.draws)/eb.games*100)}%</span>` : '') +
    (ms.total ? `<span class="ai-badge stat" title="В базах: ${ms.total} записей (${ms.w}–${ms.d}–${ms.l}; ? ${ms.unknown})">${ms.total}·${known?Math.round((ms.w+0.5*ms.d)/known*100)+'%':'—'}</span>` : '');
  const chosen=selectedAnalysisSan()===l.san;
  return `<div class="ai-line${chosen?' preview-selected':''}" data-ai="${i}" title="Показать вариант ${esc(l.san)}">` +
    `<span class="ai-n">${i + 1}.</span><button type="button" class="ai-mv ai-preview-btn" aria-pressed="${chosen}" aria-label="Показать вариант ${esc(l.san)}">${esc(l.san)}</button><span class="ai-ls">${formatOutcome(l.fact,l.scoreWhite,true)}</span>` +
    `<div class="ai-sub">${badges}${continuationHTML(l.pv||l.san,state,'analysis',i,l.san,expanded.has(l.san),chosen)}</div></div>`;
}).join('') + `</div>`;

  const scroll=body.scrollTop;body.dataset.position=lastAi.position||'';body.innerHTML = html;body.scrollTop=scroll;
  drawAiArrow();
}

$('#analysis-body')?.addEventListener('click',(e)=>{
  const play=e.target.closest('[data-ai-play]');
  if(play){const l=lastAi.result?.lines?.[Number(play.dataset.aiPlay)];if(l&&lastAi.position===positionKey(history.currentState))playAiMove(l.move);return;}
  const alternative=e.target.closest('[data-ai-alternative]');
  if(alternative){
    const l=lastAi.result?.lines?.[Number(alternative.dataset.aiAlternative)];if(!l||lastAi.position!==positionKey(history.currentState))return;
    try{const result=history.addAnalysisLine(history.current,l.pv||l.san,{allowExtend:true});if(result.changed||result.alternative||result.extended){openPanel('notation-panel');showToast(result.changed?(result.extended?'Продолжение добавлено в нотацию':'Вариант добавлен в нотацию'):'Вариант уже есть в нотации');}else showToast('Вариант уже есть в нотации');}catch(err){showToast(err.message,'error');}return;
  }
  if(e.target.closest('details'))return;
  const line = e.target.closest('.ai-line[data-ai]'); if (!line) return;
  const l = lastAi.result?.lines?.[Number(line.dataset.ai)];
  if(l?.move&&lastAi.position===positionKey(history.currentState)){
    selectedAnalysis=selectedAnalysisSan()===l.san?null:{node:history.current,san:l.san};
    renderAnalysis();
  }
});
function playAiMove(mv) {
  if(mode!=='analyze')return;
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
  const boardEl = $('#board'),prefs=loadPrefs();
  const live=!reviewUI?.busy&&!$('#analysis-panel')?.hidden&&prefs.analysisOn!==false;
  const reviewing=!$('#review-panel')?.hidden;
  if(mode!=='analyze'||prefs.aiArrow===false||(!live&&!reviewing)){svg.replaceChildren();svg.style.display='none';return;}
  // The blue arrow is the recorded *next* half-move from the position on
  // screen, not the move that produced this position or a variation.
  const node=history.current,line=mainLine(history.root),idx=line.indexOf(node);
  const played=idx>=0?line[idx+1]?.move:null;
  const review=reviewing?reviewUI?.boardMoves(node):null;
  const legalResult=live&&lastAi.position===positionKey(history.currentState)&&!lastAi.result?.over?lastAi.result?.lines:null;
  const useReview=reviewing&&(!live||arrowSource==='review');
  const limit=Math.max(1,Math.min(5,Number(prefs.aiArrowCount)||3));
  const recommendations=useReview?(review?.best?[{move:review.best,rank:1,kind:'recommended',color:BEST_ARROW_COLOR,width:.05,loss:0}]:[]):
    recommendedArrowPlan(legalResult,history.currentState.turn,limit,selectedAnalysisSan());
  const samePath=(a,b)=>a&&b&&a.path.length===b.path.length&&a.path.every((sq,i)=>sq===b.path[i]);
  const arrows=recommendations.filter(a=>!samePath(a.move,played)).reverse();
  if(played)arrows.push({move:played,color:PLAYED_ARROW_COLOR,kind:'played',rank:0,width:.05,loss:0});
  if(!arrows.length){svg.replaceChildren();svg.style.display='none';return;}
  const squares=[...boardEl.children].filter(el=>el.classList.contains('square'));
  const W=boardEl.clientWidth,H=boardEl.clientHeight,cell=W/8;
  const bounds=boardEl.getBoundingClientRect();
  const ox=bounds.left+boardEl.clientLeft,oy=bounds.top+boardEl.clientTop;
  if(!W||!H)return;
  const paths=[];
  arrows.forEach(({move,color,kind,rank,width,loss})=>{
    const sw=Math.max(.9,cell*width),scale=width/.05;
    const points=move.path.map(sq=>squares.findIndex(el=>Number(el.dataset.sq)===sq));
    if(points.length<2||points.some(i=>i<0))return;
    const coords=points.map(i=>{const r=squares[i].getBoundingClientRect();return [r.left+r.width/2-ox,r.top+r.height/2-oy];});
    const tip=coords.at(-1),prev=coords.at(-2),dx=tip[0]-prev[0],dy=tip[1]-prev[1],len=Math.hypot(dx,dy);
    if(!len)return;
    const ux=dx/len,uy=dy/len;
    const headLength=Math.min(cell*(.10+.06*scale),len*.65),half=cell*(.045+.03*scale);
    const base=[tip[0]-ux*headLength,tip[1]-uy*headLength];
    const left=[base[0]-uy*half,base[1]+ux*half],right=[base[0]+uy*half,base[1]-ux*half];
    // Shaft ends just 2 CSS pixels inside the triangle. Draw both
    // dark edge first, then opaque shaft and head; no seam at junction.
    const overlap=Math.min(2,headLength*.15),end=[base[0]+ux*overlap,base[1]+uy*overlap];
    const shaft=[...coords.slice(0,-1),end].map(p=>p.join(',')).join(' ');
    const route=coords.map(p=>p.join(',')).join(' '),d=`M${left.join(',')} L${tip.join(',')} L${right.join(',')} Z`;
    const outline=Math.min(.75,Math.max(.45,cell*.013));
    paths.push(`<g data-arrow-group="${kind}" data-rank="${rank}"><polyline data-arrow-outline="shaft" points="${shaft}" fill="none" stroke="#101820" stroke-width="${sw+2*outline}" stroke-linecap="round" stroke-linejoin="round"/><path data-arrow-outline="head" d="${d}" fill="#101820" stroke="#101820" stroke-width="${2*outline}" stroke-linejoin="round"/><polyline data-arrow="${kind}" data-rank="${rank}" data-route="${route}" data-overlap="${overlap}" data-loss="${loss}" points="${shaft}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="butt" stroke-linejoin="round"/><circle cx="${coords[0][0]}" cy="${coords[0][1]}" r="${sw/2}" fill="${color}"/><path data-arrowhead="${kind}" data-rank="${rank}" data-tip="${tip.join(',')}" data-base="${base.join(',')}" d="${d}" fill="${color}"/></g>`);
  });
  svg.setAttribute('width',W);svg.setAttribute('height',H);svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.style.display=paths.length?'block':'none';
  svg.innerHTML=paths.join('');

}

window.addEventListener('resize', () => drawAiArrow());
document.addEventListener('app:board-style',drawAiArrow);
if(globalThis.ResizeObserver)new ResizeObserver(drawAiArrow).observe($('#board'));
for(const [id,source] of [['review-panel','review'],['analysis-panel','analysis']])$('#'+id).addEventListener('pointerdown',()=>{arrowSource=source;drawAiArrow();});



/* ── запуск ── */
(async function boot() {
  let prefs = loadPrefs();
  if (!prefs.orientFix) prefs = savePrefs({ flipped: false, orientFix: 3 });
  if (THEME_IDS.includes(prefs.theme)) document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.dataset.board = BOARD_IDS.includes(prefs.board) ? prefs.board : 'classic';

  masterUI=initMasterUI({onUpdate:()=>{libraryUI?.refresh();archiveUI?.refresh();scheduleAnalysis();}});
  reviewUI=initGameReview({history,getOptions:()=>analysisPrefs(loadPrefs()),stopLive:stopLiveForReview,decorateGrade,beforeRun:()=>Promise.all([whenOpeningBookReady(),initializeEngineBook().catch(()=>null)]),onUpdate:()=>scheduleAnalysis(),onSelect:n=>{arrowSource='review';history.goToNode(n);},onBoardUpdate:()=>{updateReviewBlocking();drawAiArrow();},onAlternative:(node,pv)=>{try{const r=history.addAnalysisLine(node,pv,{preserveRecordedTail:true});if(!r.alternative){history.goToNode(node);showToast('Продолжение уже совпадает с записью партии');return;}openPanel('notation-panel');showToast(r.changed?(r.analysisTail?'Аналитическое продолжение добавлено':'Вариант добавлен в нотацию'):'Вариант уже есть в нотации');}catch(e){showToast(e.message,'error');}},onExamples:(n,move)=>{history.goToNode(n);openPanel('library-panel');libraryUI?.showMove(move);}});
  // The worker and verified bases start only when analysis is requested.
  bindThemePickers();
  initSettings();
  wireBottomTabs();
  applyLayout();
  initOpeningsUI({ history });
  setCaptureSep(':');
  sync();
  syncMetaPanel();
  updateThemeMenu();
  updateBoardMenu();
  libraryUI=initLibraryUI({history,openGame:(pdn,ply)=>loadSelectedGame(pdn,ply,'библиотеки')});
  initGamesDBUI({loadGame:game=>loadSelectedGame(null,0,'базы',game)});
  archiveUI=initArchiveUI({openGame:pdn=>loadSelectedGame(pdn,0,'архива')});
  // Restore before enabling the writer. A restored bot session never starts
  // an unsolicited move, even if it was thinking when Android closed it.
  try{
    const saved=await readSession();
    if(saved){
      gameHeaders={...saved.headers};setCaptureSep(gameHeaders.GameType?sepForGameType(gameHeaders.GameType):':');
      history.loadFromTree(saved.rootState,saved.tree);
      const cursor=resolvePath(history.root,saved.cursor);
      if(saved.mode==='play'&&validMode(saved.botMode)){
        playTip=resolvePath(history.root,saved.tip||saved.cursor);playOwnGame=!!saved.ownGame;previousPlayTab=saved.previousPlayTab;
        botGame.start(saved.botMode);botGame.paused=true;mode='play';
      }else if(saved.mode==='setup'&&saved.setup?.board?.length===64&&['w','b'].includes(saved.setup.turn)){
        mode='setup';setupBoard=saved.setup.board.slice();setupTurn=saved.setup.turn;activeTool=['w','W','b','B'].includes(saved.setup.tool)?saved.setup.tool:'w';headersSnapshot=saved.setup.headersSnapshot||gameHeaders;
        previousAnalyzeTab=saved.previousAnalyzeTab;boardUI.setSetupMode(true);fillSetupMetaFields();
        document.querySelectorAll('[data-turn-choice]').forEach(b=>b.classList.toggle('active',b.dataset.turnChoice===setupTurn));
        document.querySelectorAll('.tool[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===activeTool));
      }
      if(saved.tab)$('#side-right').dataset.activeTab=saved.tab;
      history.goToNode(cursor);sync();syncMetaPanel();
      if(saved.recoveredMoves)showToast('Восстановлены допустимые ходы. Ошибочное продолжение старой версии сохранено в резервной копии.','error',9000);
    }else{const legacy=localStorage.getItem(LEGACY_RESEARCH_GAME);if(legacy&&history.isEmpty){loadPDNText(legacy,{restore:true});localStorage.removeItem(LEGACY_RESEARCH_GAME);}}
    sessionReady=true;checkpoint();
  }catch(e){showToast('Не удалось восстановить черновик: '+e.message,'error',7000);sessionReady=false;}
  const native=globalThis.CheckersAndroid;
  if(native)document.documentElement.classList.add('android-app');
  // Paint only after final layout, no detached panels or delayed fade-in.
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    document.documentElement.removeAttribute('data-booting');
    window.__checkersBootReady=true;native?.ready?.();
  }));
})();
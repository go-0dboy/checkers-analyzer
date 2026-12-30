/** 64-cell UI/PDN adapter. All legal moves and position transitions
 * are provided by the pinned upstream Russian Draughts engine.
 */
import rd from './vendor/rd-engine.js';
import {advanceAdjudication,specialDraw} from './adjudication.js';

export const SIZE = 8;
export const WHITE = 'w';
export const BLACK = 'b';


/* ── геометрия доски ─────────────────────────────────────────────── */
export const idx = (file, rank) => rank * SIZE + file;
export const fileOf = (i) => i % SIZE;
export const rankOf = (i) => Math.floor(i / SIZE);
export const isDarkSquare = (i) => (fileOf(i) + rankOf(i)) % 2 === 0;
export const opposite = (color) => (color === WHITE ? BLACK : WHITE);

/** Алгебраическое имя клетки («c3») → индекс; -1 при невалидном вводе. */
export function nameToIdx(name) {
  const m = /^([a-h])([1-8])$/i.exec(String(name).trim());
  if (!m) return -1;
  return idx(m[1].toLowerCase().charCodeAt(0) - 97, parseInt(m[2], 10) - 1);
}
/** Индекс → алгебраическое имя клетки. */
export function squareName(i) {
  return 'abcdefgh'[fileOf(i)] + String(rankOf(i) + 1);
}

/* ── предикаты фигуры ────────────────────────────────────────────── */
export const colorOf = (p) => (p === 'w' || p === 'W' ? WHITE : BLACK);
export const isKingPiece = (p) => (p === 'W' || p === 'B');
export const pieceChar = (color, king) => (king ? color.toUpperCase() : color);

/* ── состояние ───────────────────────────────────────────────────── */
/**
 * Создаёт состояние. ply 0 = ход белых («N.»), ply 1 = ход чёрных («N...»),
 * поэтому позиция с очередью чёрных стартует с ply 1 — это держит нумерацию
 * нотации корректной при загрузке FEN с ходом чёрных.
 * @param {Array} board массив 64
 * @param {string} turn WHITE | BLACK
 */
export function createState(board, turn = WHITE) {
  return { board: board.slice(), turn, plies: turn === WHITE ? 0 : 1, reversiblePly:0, repetitionKeys:[],smallMaterialPly:0,roadMoves:0 };
}

/** Стандартная начальная расстановка. */
export function initialState() {
  const board = new Array(SIZE * SIZE).fill(null);
  for (let r = 0; r < SIZE; r++) {
    for (let f = 0; f < SIZE; f++) {
      const i = idx(f, r);
      if (!isDarkSquare(i)) continue;
      if (r <= 2) board[i] = 'w';
      else if (r >= 5) board[i] = 'b';
    }
  }
  return createState(board, WHITE);
}

/** Поверхностная копия состояния (доска клонируется). */
export function cloneState(state) {
  return { board: state.board.slice(), turn: state.turn, plies: state.plies || 0, reversiblePly:state.reversiblePly||0,repetitionKeys:(state.repetitionKeys||[]).map(k=>k.slice()),smallMaterialPly:state.smallMaterialPly||0,roadMoves:state.roadMoves||0 };
}

const squares=rd.SQUARE_NAMES.map(nameToIdx);
const reverse=new Int8Array(64).fill(-1);
squares.forEach((sq,i)=>reverse[sq]=i);
const pieces=[null,'w','W','b','B'];
function fillPosition(p,state) {
  p.clear();
  if(state.board.length!==64||!['w','b'].includes(state.turn))throw new Error('Некорректная позиция');
  const counts=[0,0];
  for(let i=0;i<64;i++)if(state.board[i]){
    const piece=pieces.indexOf(state.board[i]),sq=reverse[i];
    if(sq<0||piece<1)throw new Error('Некорректная фигура');
    if(++counts[piece<=2?0:1]>12)throw new Error('На доске не может быть больше 12 шашек одного цвета');
    p.setPiece(sq,piece);
  }
  p.setSideToMove(state.turn==='w'?rd.WHITE:rd.BLACK);
  p.reversiblePly=Math.max(0,Math.min(65535,Number(state.reversiblePly)||0));
  // Only reversible ancestry matters. Import keys into the pinned engine's
  // history; undo never crosses the root. FEN without ancestry remains unknown.
  const past=(state.repetitionKeys||[]).slice(-Math.min(30,p.reversiblePly));
  p._historyPly=p.reversiblePly?past.length:0;
  for(let i=0;i<p._historyPly;i++){p._histKey[i]=past[i][0];p._histKeyHi[i]=past[i][1];}
  return p;
}
export function toPosition(state){return fillPosition(new rd.Position(),state);}
export function fromPosition(p){
  const board=new Array(64).fill(null);
  for(let i=0;i<32;i++)board[squares[i]]=pieces[p.getPiece(i)];
  const repetitionKeys=[];for(let i=Math.max(0,p._historyPly-Math.min(30,p.reversiblePly));i<p._historyPly;i++)repetitionKeys.push([p._histKey[i]>>>0,p._histKeyHi[i]>>>0]);
  return {board,turn:p.sideToMove===rd.WHITE?'w':'b',plies:0,reversiblePly:p.reversiblePly,repetitionKeys,smallMaterialPly:0,roadMoves:0};
}
export function encode(state,move){
  return rd.encodeMove64(reverse[move.from],reverse[move.to],move.isCapture,
    move.king&&!isKingPiece(state.board[move.from]),move.captures.length,move.captures.map(s=>reverse[s]));
}
// UI operations are synchronous and can reuse a scratch upstream position.
// Search always owns a different position.
const scratch=new rd.Position();
export function getLegalMoves(state){
  const p=fillPosition(scratch,state);
  return rd.generateAllRoutes(p,p.sideToMove).map(r=>({
    from:squares[r.from],to:squares[r.to],path:r.path.map(i=>squares[i]),
    captures:r.captures.map(i=>squares[i]),king:isKingPiece(state.board[squares[r.from]])||r.promo,isCapture:r.capture
  }));
}
export function getMovesForPiece(state,from){return getLegalMoves(state).filter(m=>m.from===from);}
export function hasMandatoryCapture(state){const p=fillPosition(scratch,state);return rd.hasCapture(p,p.sideToMove);}
export function findMoves(state,from,to){return getLegalMoves(state).filter(m=>m.from===from&&m.to===to);}
export function makeMove(state,move){
  const p=fillPosition(scratch,state);
  const {lo,hi}=encode(state,move);
  p.doMove64(lo,hi);
  const next=fromPosition(p);
  next.plies=(state.plies||0)+1;
  return advanceAdjudication(state,next,move);
}

/**
 * Статус партии: окончена ли, победитель/ничья, причина.
 * Победа — когда у стороны нет легальных ходов (шашечный «мат»).
 * Даже две дамки могут иметь немедленное обязательное взятие;
 * оценка окончания принадлежит поиску/проверенной базе, а не счётчику фигур.
 * NOTE: модель 30 обратимых полуходов согласована с движком;
 *       два специальных пятиходовых правила реализованы отдельно в adjudication.js; остальные правила окончаний не реализованы.
 */
export function getGameStatus(state) {
  if (getLegalMoves(state).length === 0) {
    return { over: true, winner: opposite(state.turn), reason: 'сторона, которой ходить, не имеет легальных ходов' };
  }
  if ((state.reversiblePly||0)>=8&&scratch.isRepetition(3)) return {over:true,winner:null,reason:'Троекратное повторение позиции'};
  const special=specialDraw(state);if(special)return {over:true,winner:null,...special};
  if ((state.reversiblePly||0)>=30) return {over:true,winner:null,reason:'ничья по счётчику 30 обратимых полуходов'};
  return { over: false, winner: null, reason: null };
}

/**
 * Ход → строка нотации. Разделитель взятия берётся из модульной настройки
 * (по PDN 3.0 §11: русские/шпанциретти ':', прочие 'x').
 */
export function moveToString(move) {
  const sep = move.isCapture ? captureSep : '-';
  return move.path.map(squareName).join(sep);
}

/* ── FEN (PDN 3.0, §10) ──────────────────────────────────────────── */
// Нумерация полей 1..32 по тёмным клеткам: от 8-й горизонтали к 1-й, слева направо.
const FEN_TO_IDX = new Array(33).fill(-1);
const IDX_TO_FEN = new Array(SIZE * SIZE).fill(-1);
(() => {
  let n = 1;
  for (let r = SIZE - 1; r >= 0; r--) {
    for (let f = 0; f < SIZE; f++) {
      const i = idx(f, r);
      if (isDarkSquare(i)) { FEN_TO_IDX[n] = i; IDX_TO_FEN[i] = n; n++; }
    }
  }
})();

/** Standard PDN numeric square 1..32 (same orientation as FEN). */
export function pdnSquareToIdx(n){const v=Number(n);return Number.isInteger(v)&&v>=1&&v<=32?FEN_TO_IDX[v]:-1;}

/** Состояние → FEN-строка вида «turn:W…:B…». */
export function stateToFEN(state) {
  const list = (color) => {
    const nums = [];
    for (let n = 1; n <= 32; n++) {
      const p = state.board[FEN_TO_IDX[n]];
      if (p && colorOf(p) === color) nums.push({ n, king: isKingPiece(p) });
    }
    const tokens = [];
    let i = 0;
    while (i < nums.length) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1].n === nums[j].n + 1 && nums[j + 1].king === nums[i].king) j++;
      const k = nums[i].king ? 'K' : '';
      tokens.push(nums[i].n === nums[j].n ? `${k}${nums[i].n}` : `${k}${nums[i].n}-${nums[j].n}`);
      i = j + 1;
    }
    return tokens.join(',');
  };
  return `${state.turn}:W${list(WHITE)}:B${list(BLACK)}`;
}

/**
 * FEN → состояние. Либеральное чтение: терпит точку в конце («…12.»),
 * которую §10.1 запрещает при записи, но которую ставят реальные файлы,
 * и слитный цвет секции («W13,…»). Пустые секции и «?» пропускаются.
 */
export function fenToState(fen) {
  const parts=String(fen).trim().replace(/\.\s*$/,'').split(':').map(s=>s.trim());
  if(parts.length!==3||!/^([wb])$/i.test(parts[0]))throw Error('Некорректный FEN: ожидается сторона W/B и две секции W/B');
  const turn=parts[0].toLowerCase(),board=new Array(64).fill(null),seen=new Set();
  const put=(body,color)=>{
    if(!body.trim())return;
    for(const raw of body.split(',')){
      const m=/^(K)?\s*(\d+)\s*(?:-\s*(\d+))?$/i.exec(raw.trim());
      if(!m)throw Error('Некорректный FEN-токен: «'+raw+'»');
      const king=!!m[1],from=Number(m[2]),to=m[3]?Number(m[3]):from;
      if(from<1||to>32||from>to)throw Error('Номер клетки вне диапазона 1–32: «'+raw+'»');
      for(let n=from;n<=to;n++){
        const sq=FEN_TO_IDX[n];
        if(board[sq])throw Error('Повтор или пересечение цветов на клетке '+n);
        if(!king&&(color==='w'?rankOf(sq)===7:rankOf(sq)===0))throw Error('Простая шашка на поле превращения: '+n);
        board[sq]=pieceChar(color,king);
      }
    }
  };
  for(const sec of parts.slice(1)){
    const c=sec[0]?.toLowerCase();
    if(!['w','b'].includes(c)||seen.has(c))throw Error('Нужны отдельные секции W и B без повторов');
    seen.add(c);put(sec.slice(1),c);
  }
  if(['w','b'].some(c=>board.filter(p=>p&&colorOf(p)===c).length>12))throw Error('На доске не может быть больше 12 шашек одного цвета');
  return createState(board,turn);
}

/* ── разделитель взятия по GameType (PDN 3.0, §11) ───────────────── */
// Таблица стандарта: тип 25 (русские) и 41 (шпанциретти) пишут ':', остальные 'x'.
let captureSep = ':';
export function setCaptureSep(sep) { captureSep = (sep === 'x' || sep === ':') ? sep : ':'; }
export function getCaptureSep() { return captureSep; }
export function sepForGameType(gt) {
  const s = String(gt || '').split(',')[0];
  return (s === '25' || s === '41') ? ':' : 'x';
}
/** Compatibility evaluator for previously saved training weights. No search code. */
import { WHITE, BLACK, getLegalMoves, colorOf, isKingPiece, isManPiece, fileOf, rankOf } from './engine.js';
const MAN=100, KING=330;
/* ── геометрия и таблицы ценности полей (теория русских шашек) ── */
const sq = (f, r) => r * 8 + f;
const centerish = (i) => { const f = fileOf(i), r = rankOf(i); return f >= 2 && f <= 5 && r >= 2 && r <= 5; };
const longDiag = (i) => fileOf(i) === rankOf(i) || fileOf(i) + rankOf(i) === 7;
const inB = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const GOLD_W = new Set([sq(3, 3), sq(5, 3), sq(2, 4), sq(4, 4)]);   // d4 f4 c5 e5
const CENTER_W = new Set([sq(2, 2), sq(4, 2), sq(3, 1), sq(5, 1)]); // c3 e3 d2 f2
const GOLD_B = new Set([sq(3, 4), sq(5, 4), sq(2, 3), sq(4, 3)]);
const CENTER_B = new Set([sq(2, 5), sq(4, 5), sq(3, 6), sq(5, 6)]);
const BACKWARD_W = new Set([sq(0, 0), sq(7, 1)]);                   // a1 h2
const BACKWARD_B = new Set([sq(7, 7), sq(0, 6)]);                   // h8 a7

/* ── обучаемые веса оценки (материал фиксирован, учатся только признаки) ── */
export const WEIGHT_DEFAULTS = {
  adv: 3, gold: 12, center: 6, edge: -6, backward: -3,
  support: 4, isolated: -6, column: 4, bridge: 3, kol: 8, outpost: 6,
  passedEarly: 5, passedLate: 12, mobility: 2, development: 2,
  frozen: 6, mobDiff: 1,
};
let W = { ...WEIGHT_DEFAULTS };
export function setLegacyWeights(w) { W = { ...WEIGHT_DEFAULTS, ...(w || {}) }; }
export function getWeights() { return { ...W }; }

let boardRef = null;
function friendlyAt(f, r, color) { return inB(f, r) && boardRef[r * 8 + f] && colorOf(boardRef[r * 8 + f]) === color; }
function pieceCount(state) { let t = 0; for (const p of state.board) if (p) t++; return t; }

/** Проходная шашка: на обеих передних диагоналях нет вражеских простых-перехватчиков. */
function passedMan(state, i, w) {
  const f = fileOf(i), r = rankOf(i), step = w ? 1 : -1, enemy = w ? BLACK : WHITE;
  for (const df of [-1, 1]) {
    let nf = f + df, nr = r + step;
    while (inB(nf, nr)) {
      const p = state.board[nr * 8 + nf];
      if (p && colorOf(p) === enemy && isManPiece(p)) return false;
      nf += df; nr += step;
    }
  }
  return true;
}

/** true, если у простой шашки цвета w на i нет ни тихого хода, ни взятия (связана/заперта). */
function hasAnyMove(state, i, w) {
  const f = fileOf(i), r = rankOf(i), dir = w ? 1 : -1, me = w ? WHITE : BLACK;
  for (const df of [-1, 1]) {
    const nf = f + df, nr = r + dir;
    if (inB(nf, nr) && !state.board[nr * 8 + nf]) return true;
  }
  for (const [df, dr] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const nf = f + df, nr = r + dr, bf = f + 2 * df, br = r + 2 * dr;
    if (!inB(nf, nr) || !inB(bf, br)) continue;
    const p = state.board[nr * 8 + nf];
    if (p && colorOf(p) !== me && !state.board[br * 8 + bf]) return true;
  }
  return false;
}

/** Материал с точки зрения стороны, которой ходить (микродобавка к матовой оценке). */
function materialSide(state) {
  let s = 0;
  for (const p of state.board) if (p) { const v = isKingPiece(p) ? KING : MAN; s += colorOf(p) === WHITE ? v : -v; }
  return (state.turn === WHITE ? 1 : -1) * s;
}

/** Ручные эндшпильные знания (действуют, пока база не покрыла состав). */
function endgameKnowledge(total, matW, wMen, bMen, wK, bK) {
  if (total > 6) return 0;
  let b = 0;
  b += Math.sign(matW) * Math.min(Math.abs(matW), 400) * 0.15;
  if (wK >= 1 && bK === 0 && bMen >= 1 && wMen === 0) b += 120;
  if (bK >= 1 && wK === 0 && wMen >= 1 && bMen === 0) b -= 120;
  if (wK >= 2 && bK === 1 && wMen === 0 && bMen === 0) b += 200;
  if (bK >= 2 && wK === 1 && bMen === 0 && wMen === 0) b -= 200;
  b += (wK - bK) * 15;
  return b;
}

/** Агрегаты признаков (с позиции белых) + фиксированная часть оценки. */
function computeAggs(state) {
  boardRef = state.board;
  let fixed = 0, total = 0, wMen = 0, bMen = 0, wK = 0, bK = 0, matW = 0;
  const A = {
    adv: 0, gold: 0, center: 0, edge: 0, backward: 0,
    support: 0, isolated: 0, column: 0, bridge: 0, kol: 0, outpost: 0,
    passedEarly: 0, passedLate: 0, mobility: 0, development: 0,
    frozen: 0, mobDiff: 0,
  };
  for (let i = 0; i < 64; i++) {
    const p = state.board[i]; if (!p) continue; total++;
    const f = fileOf(i), r = rankOf(i), w = colorOf(p) === WHITE, adv = w ? r : 7 - r;
    const sgn = w ? 1 : -1, col = w ? WHITE : BLACK;
    if (isKingPiece(p)) {
      w ? wK++ : bK++;
      matW += w ? KING : -KING;
      fixed += sgn * (KING + (centerish(i) ? 10 : 0) + (longDiag(i) ? 12 : 0) + (total <= 8 ? 40 : 0));
    } else {
      w ? wMen++ : bMen++;
      matW += w ? MAN : -MAN;
      fixed += sgn * MAN;
      A.adv += sgn * adv;
      if (w ? GOLD_W.has(i) : GOLD_B.has(i)) A.gold += sgn;
      else if (w ? CENTER_W.has(i) : CENTER_B.has(i)) A.center += sgn;
      if (f === 0 || f === 7) A.edge += sgn;
      if ((w ? BACKWARD_W.has(i) : BACKWARD_B.has(i)) && total > 16) A.backward += sgn;
      const bd = w ? -1 : 1;
      const sup = friendlyAt(f - 1, r + bd, col) || friendlyAt(f + 1, r + bd, col);
      const anyNb = sup || friendlyAt(f - 1, r - bd, col) || friendlyAt(f + 1, r - bd, col);
      if (sup) A.support += sgn; else if (!anyNb) A.isolated += sgn;
      const dir = w ? 1 : -1;
      if (friendlyAt(f + 1, r + dir, col) && friendlyAt(f + 2, r + 2 * dir, col)) A.column += sgn;
      if (total > 16 && (w ? (i === 0 || i === 9) : (i === 63 || i === 62))) A.bridge += sgn;
      if ((w && (i === 34 || i === 37) && sup) || (!w && (i === 26 || i === 29) && sup)) A.kol += sgn;
      if (centerish(i) && adv >= 4) A.outpost += sgn;
      if (total <= 12 && passedMan(state, i, w)) {
        if (total <= 8) A.passedLate += sgn; else A.passedEarly += sgn;
      }
      if (!hasAnyMove(state, i, w)) A.frozen += w ? -1 : 1; // своя запертая — плохо, чужая — хорошо
    }
  }
  const totalMen = wMen + bMen;
  if (matW > 0) fixed += totalMen * 3; else if (matW < 0) fixed -= totalMen * 3; // анти-разменный bias
  const mobSide = getLegalMoves(state).length;
  A.mobility = (state.turn === WHITE ? 1 : -1) * mobSide;
  if (total <= 16) { // цугцванг-прокси: перевес по мобильности
    const other = state.turn === WHITE ? BLACK : WHITE;
    const mobOther = getLegalMoves({ ...state, turn: other }).length;
    const mobW = state.turn === WHITE ? mobSide : mobOther;
    const mobB = state.turn === WHITE ? mobOther : mobSide;
    A.mobDiff = mobW - mobB;
  }
  if (total > 18) { // темп развития в дебюте
    let dev = 0;
    for (let i = 0; i < 64; i++) {
      const p = state.board[i];
      if (p && !isKingPiece(p)) {
        const r = rankOf(i);
        if (colorOf(p) === WHITE) dev += r >= 2 ? 1 : 0; else dev -= r <= 5 ? 1 : 0;
      }
    }
    A.development = dev;
  }
  return { A, fixed, total, totalMen, matW, wK, bK, wMen, bMen };
}

/** Вектор признаков с позиции белых — для обучающего воркера. */
export function phiWhite(state) { return computeAggs(state).A; }

/** Оценка с позиции белых. */
export function evaluate(state) {
  const { A, fixed, total, totalMen, matW, wK, bK, wMen, bMen } = computeAggs(state);
  let base = fixed;
  for (const k in W) base += W[k] * (A[k] || 0);
  if (total <= 6 && Math.abs(matW) <= MAN) base = Math.round(base * 0.6);   // ничейная шкала
  if (totalMen === 0) {                                                      // гашение дамочных
    const kd = Math.abs(wK - bK);
    base = Math.sign(base) * Math.min(Math.abs(base), kd >= 2 ? 300 : 60);
  }
  base += endgameKnowledge(total, matW, wMen, bMen, wK, bK);
  return base;
}

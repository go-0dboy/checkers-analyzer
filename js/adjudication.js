/** Tournament game adjudication, independent of the pinned move generator.
 * 6.1.8.5 and 6.1.8.6 (2–3 figures); other legacy engine rules are unchanged.
 * Source: Ministry of Sport order 201, 17.03.2022, Russian draughts.
 */
import {ROAD_DRAW_MASK} from './road-draw-mask.js';
const mask=Uint8Array.from(atob(ROAD_DRAW_MASK),c=>c.charCodeAt(0));
const road=i=>i%8===Math.floor(i/8);
const off=[];
for(let i=0;i<64;i++)if((i%8+Math.floor(i/8))%2===0&&!road(i))off.push(i);
const offIndex=new Int8Array(64).fill(-1);off.forEach((sq,i)=>offIndex[sq]=i);
const C2=n=>n*(n-1)/2;
function pieces(board){
 const w=[],b=[];
 for(let i=0;i<64;i++){const p=board[i];if(p==='w'||p==='W')w.push(i);else if(p==='b'||p==='B')b.push(i);if(w.length+b.length>4)return null;}
 return {w,b};
}
function small(board,men){return !!men&&men.w.length+men.b.length<=3&&men.w.some(i=>board[i]==='W')&&men.b.some(i=>board[i]==='B');}
function strongSide(board,men){
 if(!men)return null;
 for(const side of ['w','b']){
  const strong=men[side],weak=men[side==='w'?'b':'w'];
  if(strong.length===3&&weak.length===1&&strong.every(i=>!road(i))&&road(weak[0])&&board[weak[0]]===(side==='w'?'B':'W'))return side;
 }
 return null;
}
function roadTheoreticalDraw(state,men,side){
 const strong=men[side].map(i=>side==='w'?i:63-i).sort((a,b)=>a-b);
 const a=offIndex[strong[0]],b=offIndex[strong[1]],c=offIndex[strong[2]];
 let rank=0;for(let i=0;i<a;i++)rank+=C2(23-i);for(let i=a+1;i<b;i++)rank+=23-i;rank+=c-b-1;
 let types=0;for(let i=0;i<3;i++)if(state.board[side==='w'?strong[i]:63-strong[i]]===side.toUpperCase())types|=1<<i;
 const weak=men[side==='w'?'b':'w'][0],r=Math.floor((side==='w'?weak:63-weak)/8);
 const bit=((rank*8+types)*8+r)*2+(state.turn===side?0:1);
 return !!(mask[bit>>3]&(1<<(bit&7)));
}
export function adjudicationKey(s){return (s.smallMaterialPly||0)+':'+(s.roadMoves||0);}
export function advanceAdjudication(before,after,move){
 const n=pieces(after.board);if(!n)return after;
 const p=pieces(before.board);
 if(small(after.board,n)&&small(before.board,p)&&!move.isCapture&&!(move.king&&before.board[move.from]===before.turn))
   after.smallMaterialPly=Math.min(10,(before.smallMaterialPly||0)+1);
 const strong=strongSide(after.board,n);
 if(strong&&strong===strongSide(before.board,p))after.roadMoves=Math.min(5,(before.roadMoves||0)+(before.turn===strong?1:0));
 return after;
}
// A newly supplied board/FEN cannot inherit an unknown count. Only actual
// moves on its branch establish these counters. A tablebase WIN or LOSS
// excludes automatic road adjudication (the rule's winning-position exception).
export function specialDraw(state){
 if((state.smallMaterialPly||0)<10&&(state.roadMoves||0)<5)return null;
 const men=pieces(state.board);
 if((state.smallMaterialPly||0)>=10&&small(state.board,men))
  return {source:'small-endgame',reason:'5 ходов без изменения соотношения сил (2–3 фигуры)'};
 const side=strongSide(state.board,men);
 if((state.roadMoves||0)>=5&&side&&roadTheoreticalDraw(state,men,side))
  return {source:'main-diagonal',reason:'5 ходов против дамки на большой дороге'};
 return null;
}
// If the theoretical DTM goes beyond the active no-material-change limit,
// a raw decisive tablebase entry is not a proof under this rule. A capture
// or promotion may reset it, so return unknown rather than a false draw.
export function smallEndgameRemaining(state){
 return small(state.board,pieces(state.board))?Math.max(0,10-(state.smallMaterialPly||0)):Infinity;
}
export function admissibleTablebase(state,tb){return tb&&(!tb.wdl||tb.dtm<=smallEndgameRemaining(state))?tb:null;}

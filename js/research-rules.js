/** Experimental deterministic part of FSR 2022 rules; not a referee.
 * Rules 5.4.12.1.3, 6.1.8.3-6,8. Subjective 6.1.8.7 is not
 * automatically adjudicated. See README for 6.1.8.5 uncertainty.
 */
import rd from './vendor/rd-engine.js';
export const RULES='fsr201-2022-deterministic-v3';
// 9 UTF-16 code units: four exact 32-bit boards + side to move.
export const boardKey=p=>{const b=p.b;return String.fromCharCode(b[0]&65535,b[0]>>>16,b[1]&65535,b[1]>>>16,b[2]&65535,b[2]>>>16,b[3]&65535,b[3]>>>16,p.sideToMove);};
const road=rd.SQUARE_NAMES.reduce((a,n,i)=>n.charCodeAt(0)-97===Number(n[1])-1?(a|(1<<i))>>>0:a,0);
const count=x=>rd.popcount(x>>>0);
export function shape(p){
 const n=p.b.map(count),w=n[0]+n[1],b=n[2]+n[3];
 const strong=b===1&&n[3]===1&&w>=3?0:w===1&&n[1]===1&&b>=3?1:-1;
 const x=strong===0?w:b,k=strong===0?n[1]:n[3],i=strong*2;
 const occupancy=strong<0?0:p.b[i]|p.b[i+1];
 const weakRoad=strong>=0&&!!(p.b[(strong^1)*2+1]&road);
 return {pieces:w+b,bothKings:n[1]>0&&n[3]>0,dom:strong>=0&&k>=3&&(x>3||!!(occupancy&road))?strong:-1,
   five:strong>=0&&x===3&&!(occupancy&road)&&weakRoad?strong:-1,strong};
}
export function initial(p){
 return {material:0,quiet:0,domMoves:0,fiveMoves:0,rep:[boardKey(p)]};
}
export function nextContext(p,c,lo,hi){
 const m=rd.decodeMove64(lo,hi),side=p.sideToMove,man=!(p.b[side*2+1]&(1<<m.from)),before=shape(p);
 p.doMove64(lo,hi);
 const after=shape(p),reset=m.capture||m.promo;
 return {material:reset||!before.bothKings||!after.bothKings?0:Math.min(120,c.material+1),
 quiet:reset||man?0:Math.min(120,c.quiet+1),
 // The 15-move clock counts stronger-side moves since the material
 // configuration arose; road possession is checked at adjudication.
 domMoves:reset||after.strong<0||before.strong!==after.strong?0:Math.min(15,c.domMoves+(side===after.strong?1:0)),
 // The 5-move special clock requires uninterrupted qualifying geometry.
 fiveMoves:reset||after.five<0||after.five!==before.five?0:Math.min(5,c.fiveMoves+(side===after.five?1:0)),
 // All man moves are irreversible for repetition (even without capture).
 rep:reset||man?[boardKey(p)]:[...c.rep,boardKey(p)]};
}
// Exact string, no hash collisions. Repetition relevant counts, not move order.
export function stateKey(p,c){
 return boardKey(p)+String.fromCharCode(c.material,c.quiet,c.domMoves,c.fiveMoves)+(c.rep.length===1?c.rep[0]:[...c.rep].sort().join(''));
}
export function adjudication(p,c,legalCount){
 if(!legalCount)return {bounds:[-1,-1],reason:'no-move'};
 const k=boardKey(p),s=shape(p);
 if(c.rep.filter(x=>x===k).length>=3)return {bounds:[0,0],reason:'repetition'};
 const materialLimit=s.pieces<=3?10:s.pieces<=5?60:s.pieces<=7?120:Infinity;
 if(s.bothKings&&c.material>=materialLimit)return {bounds:[0,0],reason:'6.1.8.6'};
 const quietLimit=s.pieces>=4&&s.pieces<=5?30:s.pieces>=6&&s.pieces<=7?50:Infinity;
 if(c.quiet>=quietLimit)return {bounds:[0,0],reason:'6.1.8.8'};
 if(s.dom>=0&&c.domMoves>=15)return {bounds:[0,0],reason:'6.1.8.3-4'};
 if(s.five>=0&&c.fiveMoves>=5)return {bounds:[-1,1],reason:'6.1.8.5-exception'};
 return null;
}
export function tablebaseBounds(p,c,tb,legalCount){
 const a=adjudication(p,c,legalCount);
 if(a&&a.reason!=='6.1.8.5-exception')return a;
 // Verified legacy base has a clock guard. Probe a fresh board-clock only
 // for a board-only bound. Never use a decisive result unconditionally.
 const r=tb.probeRaw(p);
 if(!r)return a;
 if(r.wdl===0)return {bounds:[0,0],reason:'tb-board-draw'};
 // Draw rules can turn a board-only win/loss into a draw, not reverse sign.
 // A short proof from an irreversible reset is safe: DTM strictly decreases
 // along the winning strategy; earliest deterministic deadline is 9 plies.
 const fresh=c.rep.length===1&&!c.material&&!c.quiet&&!c.domMoves&&!c.fiveMoves;
 if(!a&&fresh&&r.dtm<=9)return {bounds:[r.wdl,r.wdl],reason:'tb-short-fresh'};
 return {bounds:r.wdl>0?[0,1]:[-1,0],reason:a?.reason||'tb-bound'};
}

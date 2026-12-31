/** Resolve a swipe only against the legal destinations supplied by the caller.
 * Exact landings always win. A short/overshot fast diagonal flick by a man
 * can select the adjacent legal quiet move; long king moves and captures
 * require an actual landing or a small, unambiguous near-cell correction.
 */
export function diagonalFlick(g,{max=2.35,ratio=.50,min=.26}={}){
 if(!g?.fast||!(g.cell>0))return null;
 const ax=Math.abs(g.dx)/g.cell,ay=Math.abs(g.dy)/g.cell;
 if(Math.min(ax,ay)<min||Math.max(ax,ay)>max||Math.min(ax,ay)/Math.max(ax,ay)<ratio)return null;
 const f=(g.flipped?-1:1)*Math.sign(g.dx),r=(g.flipped?1:-1)*Math.sign(g.dy);
 const file=(g.from&7)+f,rank=(g.from>>3)+r;
 return file>=0&&file<8&&rank>=0&&rank<8?rank*8+file:null;
}
function distance(g,to){
 const file=(to&7)-(g.from&7),rank=(to>>3)-(g.from>>3);
 const x=file*(g.flipped?-1:1),y=rank*(g.flipped?1:-1);
 return Math.hypot(g.dx/g.cell-x,g.dy/g.cell-y);
}
export function resolveSwipeTarget(g,targets,{quietMan=false}={}){
 const legal=[...new Set(targets)].filter(sq=>Number.isInteger(sq)&&sq>=0&&sq<64&&sq!==g.from);
 if(legal.includes(g.to))return g.to;
 if(!g.fast||!(g.cell>0)||g.to===null||!legal.length)return null;
 // Some fast WebView releases repeat the initial coordinates even though the
 // actual piece was already over a legal cell. Use that recent recorded
 // landing only when the release repeats the original point (not a general
 // fallback for an out-of-board release or a deliberate return).
 if(Math.hypot(g.dx,g.dy)<3&&g.last?.age<=100&&legal.includes(g.last.to)){
  const last={...g,dx:g.last.dx,dy:g.last.dy};
  if(distance(last,g.last.to)<=.65)return g.last.to;
 }
 if(quietMan){
  const target=diagonalFlick(g);
  if(legal.includes(target))return target;
 }
 // Forgive a finger off by part of a cell, but do not guess between two
 // routes/landings. This includes flying kings and mandatory jump endpoints.
 if(Math.hypot(g.dx,g.dy)<g.cell*.40)return null;
 const ranked=legal.map(to=>({to,d:distance(g,to)})).sort((a,b)=>a.d-b.d);
 if(ranked[0].d<=.60&&(!ranked[1]||ranked[1].d-ranked[0].d>=.22))return ranked[0].to;
 return null;
}

// A fast swipe of a simple man is a directional gesture, not a precise drop.
// Decide during movement, once a clear diagonal crosses half a cell. The
// caller supplies only legal adjacent quiet destinations (never captures).
export function earlyQuietSwipe(g,targets){
 if(!g?.fast||!(g.cell>0)||Math.hypot(g.dx,g.dy)<g.cell*.52)return null;
 const target=diagonalFlick(g,{max:3.5,ratio:.44,min:.22});
 return targets?.includes(target)?target:null;
}

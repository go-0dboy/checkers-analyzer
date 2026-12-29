/** Experimental board-history proofs; deliberately separate from legacy
 * numerical grades. A saved certificate is validated before reuse. */
import {toPosition,getLegalMoves,encode,moveToString} from './rules.js';
import {initial,nextContext,boardKey,adjudication,stateKey,RULES} from './research-rules.js';
import {ProofStore,Solver,proofKey} from './research-proof.js';
import {verifiedTablebase} from './verified-tablebase.js';
import rd from './vendor/rd-engine.js';

export function researchRoots(states){
 if(!Array.isArray(states)||!states.length||states.length>2048)throw Error('Некорректная история партии');
 let p=toPosition(states[0]),c=initial(p);
 const roots=[];
 for(let i=0;i<states.length;i++){
   const s=states[i],moves=getLegalMoves(s).map(m=>({san:moveToString(m),...encode(s,m)}));
   if(boardKey(p)!==boardKey(toPosition(s)))throw Error('История позиции не совпадает');
   roots.push({i,p:toPosition(s),c,moves,turn:s.turn,plies:s.plies||0,n:s.board.filter(Boolean).length,played:null});
   const l=new rd.MoveList();rd.generateAllMoves(p,p.sideToMove,l);
   if(adjudication(p,c,l.count)){roots[i].moves=[];break;}
   if(i+1===states.length)break;
   const target=boardKey(toPosition(states[i+1]));let found=null;
   for(const m of moves){
     const cc=nextContext(p,c,m.lo,m.hi);
     const ok=boardKey(p)===target;p.undoMove();
     if(ok){found=m;break;}
   }
   if(!found)throw Error('Нелегальный переход в истории');
   roots[i].played=found.san;c=nextContext(p,c,found.lo,found.hi);
 }
 return roots;
}
export function allFacts(roots,visit){
 for(const r of roots){
   for(const t of [0,1])visit(r.p,r.c,t);
   for(const m of r.moves){
     const cc=nextContext(r.p,r.c,m.lo,m.hi);
     try{for(const t of [0,1])visit(r.p,cc,t);}finally{r.p.undoMove();}
   }
 }
}
export function verifyResearchImport(store,solver,roots,saved){
 if(!saved)return;
 try{
   store.load(saved);
   const verified=new Map();
   allFacts(roots,(p,c,t)=>solver.verify(p,c,t,verified));
   if(verified.size!==store.map.size||[...store.pins].some(k=>!verified.has(k)))throw Error('Непроверенные записи базы исследований');
 }catch(e){store.map.clear();store.pins.clear();store.bytes=0;store.full=false;throw e;}
}
export function researchResults(roots,solver,verify=false){
 const result=[];
 for(const r of roots){
   const l=new rd.MoveList();rd.generateAllMoves(r.p,r.p.sideToMove,l);
   const status=adjudication(r.p,r.c,l.count);
   let bounds=solver.interval(r.p,r.c,verify);
   const moves=[];
   if(!status)for(const m of r.moves){
     const cc=nextContext(r.p,r.c,m.lo,m.hi);
     try{const b=solver.interval(r.p,cc,verify);moves.push({san:m.san,bounds:[-b[1]||0,-b[0]||0]});}finally{r.p.undoMove();}
   }
   if(moves.length)bounds=[Math.max(bounds[0],...moves.map(m=>m.bounds[0])),Math.min(bounds[1],Math.max(...moves.map(m=>m.bounds[1])))];
   if(bounds[0]>bounds[1])throw Error('Противоречивые результаты');
   result.push({i:r.i,turn:r.turn,plies:r.plies,played:r.played,bounds,moves,reason:status?.reason||null});
 }
 return result;
}
export function uniqueResearchMove(row){
 if(row.bounds[0]!==row.bounds[1]||row.bounds[0]===-1||row.moves.length<2)return null;
 const v=row.bounds[0],choices=row.moves.filter(m=>m.bounds[0]===v&&m.bounds[1]===v);
 return choices.length===1&&row.moves.every(m=>m===choices[0]||m.bounds[1]<v)?choices[0]:null;
}
// Grow the proof horizon beyond the former artificial 52-ply cap.
// 126 is the native position stack safety ceiling, not a user setting.
export function researchHorizon(round){return [6,10,14,18,26,38,52,68,84,104,126][Math.min(10,Math.max(0,Math.trunc(round)||0))];}
export class ResearchSession{
 constructor(states,saved=null,{maxRecords=30000,maxBytes=8*1024*1024}={}){
   this.roots=researchRoots(states);
   this.store=new ProofStore(maxRecords,maxBytes);this.solver=new Solver(verifiedTablebase,this.store);
   this.elapsed=0;this.cursor=0;this.round=0;this.blocked=false;this.complete=false;
   if(saved){
     if(saved.rules!==RULES||saved.line!==this.lineKey())throw Error('Другая партия или версия правил');
     verifyResearchImport(this.store,this.solver,this.roots,saved.graph);
     this.elapsed=Math.max(0,Number(saved.elapsed)||0);
     this.cursor=Math.max(0,Math.trunc(saved.cursor)||0);this.round=Math.max(0,Math.trunc(saved.round)||0);
   }
   // All roots, including early ones; late roots get additional attention.
   const ranked=[...this.roots].sort((a,b)=>a.n-b.n||b.i-a.i);
   this.queue=[...ranked,...ranked.slice(0,Math.min(14,ranked.length))];
   this.candidates=this.queue.flatMap(r=>r.moves.map(m=>({r,m})));
 }
 lineKey(){return JSON.stringify(this.roots.map(r=>stateKey(r.p,r.c)));}
 compact(){
   allFacts(this.roots,(p,c,t)=>this.store.pin(proofKey(p,c,t)));
   return this.store.compact();
 }
 checkpoint(){
   allFacts(this.roots,(p,c,t)=>this.store.pin(proofKey(p,c,t)));
   return {rules:RULES,line:this.lineKey(),elapsed:this.elapsed,cursor:this.cursor,round:this.round,graph:this.store.snapshot()};
 }
 results(verify=false){return researchResults(this.roots,this.solver,verify);}
 step(ms=40){
   if(this.blocked||!this.candidates.length)return;
   const start=performance.now(),end=start+ms,h=researchHorizon(this.round);
   let remaining=this.candidates.length,unresolved=false;
   while(performance.now()<end-1&&remaining-->0){
     const index=this.cursor%this.candidates.length,{r,m}=this.candidates[index];
     this.cursor++;if(this.cursor>=this.candidates.length){this.cursor=0;this.round++;}
     const cc=nextContext(r.p,r.c,m.lo,m.hi);
     try{
       const a=this.solver.interval(r.p,cc);
       if(a[0]!==a[1]){
         unresolved=true;
         const budget=Math.max(1,(end-performance.now())*.5);
         this.solver.slice(r.p,cc,0,h,budget);
         if(performance.now()<end-1)this.solver.slice(r.p,cc,1,h,end-performance.now());
       }
     }finally{r.p.undoMove();}
     if(this.store.full||this.store.map.size>=this.store.max){if(!this.compact()){this.blocked=true;break;}}
   }
   if(remaining<0&&!unresolved)this.complete=true;
   this.elapsed+=performance.now()-start;
 }
}

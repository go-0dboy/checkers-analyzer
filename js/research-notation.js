import {getLegalMoves,moveToString,makeMove,encode,fromPosition} from './rules.js';
import {nextContext} from './research-rules.js';
import {mainLine} from './analysis-cache.js';
import rd from './vendor/rd-engine.js';

const norm=s=>String(s).toLowerCase().replace(/[x×]/g,':');
const exact=b=>b[0]===b[1];
const outcome=(v,turn)=>v===0?'Ничья':(v===1)===(turn==='w')?'Выигрыш белых':'Выигрыш чёрных';
// A single illustrative path through the verified certificate, not the
// entire strategy. Stop on a certified leaf, or when no exact child exists.
export function certificateLine(root,first,solver,max=24){
 const p=root.p.copy();let c=root.c,move=first,v=null;const pv=[];
 for(let i=0;i<max&&move;i++){
   pv.push(norm(move.san));c=nextContext(p,c,move.lo,move.hi);
   const b=solver.interval(p,c,true);
   if(!exact(b))break;
   v=b[0];
   const list=new rd.MoveList(),direct=solver.direct(p,c,list);
   if(!list.count||direct?.reason==='6.1.8.5-exception')break;
   // Once the path reaches the exact tablebase, that is sufficient evidence.
   if(direct&&exact(direct.bounds)&&pv.length>=2)break;
   const state=fromPosition(p);
   move=null;
   for(const m of getLegalMoves(state)){
     const e=encode(state,m),cc=nextContext(p,c,e.lo,e.hi);
     let cb;try{cb=solver.interval(p,cc,true);}finally{p.undoMove();}
     if(exact(cb)&&cb[0]===-v){move={san:moveToString(m),...e};break;}
   }
 }
 return pv;
}

export function researchDiscoveries(roots,rows,solver){
 const found=[];
 for(const row of rows){
   const root=roots[row.i];
   // No noise from already-known tablebase positions or forced moves.
   if(!root||root.n<=4||row.moves.length<2||!row.played)continue;
   const played=row.moves.find(m=>m.san===row.played);
   if(!played)continue;
   const candidates=row.moves.filter(m=>exact(m.bounds)&&m.bounds[0]>=0).sort((a,b)=>b.bounds[0]-a.bounds[0]);
   const best=candidates[0];
   if(!best){
     if(played.bounds[1]===-1&&row.bounds[1]>-1){
       const first=root.moves.find(m=>m.san===played.san);
       if(first)found.push({i:row.i,pv:certificateLine(root,first,solver),comment:'Исследование: сыгранный ход ведёт к доказанному проигрышу. '+outcome(-1,row.turn)+'. Возможность спасения до хода пока не подтверждена. Один проверенный вариант, не вся стратегия.',played:row.played,value:-1,unique:false,missed:false});
     }
     continue;
   }
   const v=best.bounds[0],unique=row.moves.every(m=>m===best||m.bounds[1]<v);
   const missed=played.bounds[1]<v;
   const newAlternative=best.san!==played.san&&!exact(played.bounds);
   if(!unique&&!missed&&!newAlternative)continue;
   const rootsForMove=root.moves.filter(m=>m.san===best.san);const first=rootsForMove[0];if(!first||rootsForMove.some(m=>m.lo!==first.lo||m.hi!==first.hi))continue;
   const pv=certificateLine(root,first,solver);
   const label=missed?(v?'Упущенный выигрыш. ':'Упущенная ничья. '):unique?(v?'Единственный выигрышный ход. ':'Единственный ход на ничью. '):'Проверенный альтернативный ход. ';
   // "Ничья" means exact under the research rules, not a zero evaluation.
   const comment='Исследование: '+label+outcome(v,row.turn)+': исход подтверждён в рамках правил исследования.'+(unique?' Все остальные ходы хуже. ':missed?' Сыгранный ход доказанно хуже. ':' Другие возможности пока не исключены. ')+'Один проверенный вариант, не вся стратегия.';
   found.push({i:row.i,pv,comment,played:row.played,value:v,unique,missed});
 }
 return found.slice(0,64);
}

const equalMove=(a,b)=>norm(moveToString(a))===norm(moveToString(b))&&a.captures.length===b.captures.length&&a.captures.every((s,i)=>s===b.captures[i]);
// Merge only into the same recorded game, preserve cursor and main line.
// Identical evidence is idempotent, including after PDN re-import.
export function applyResearchDiscoveries(history,nodes,discoveries){
 const line=mainLine(history.root);if(line.length!==nodes.length||!line.every((n,i)=>n===nodes[i]))return 0;
 let count=0;const selected=history.current;
 for(const d of discoveries||[]){
   const start=nodes[d.i];if(!start||!Array.isArray(d.pv)||!d.pv.length||d.pv.length>24||typeof d.comment!=='string')continue;
   let state=start.state,existing=start;const moves=[];let valid=true;
   for(const san of d.pv){
     const ms=getLegalMoves(state).filter(m=>norm(moveToString(m))===norm(san));
     if(!ms.length||new Set(ms.map(m=>{const e=encode(state,m);return e.lo+':'+e.hi;})).size!==1){valid=false;break;}
     const m=ms[0];moves.push(m);state=makeMove(state,m);
     existing=existing?.children[0]&&equalMove(existing.children[0].move,m)?existing.children[0]:null;
   }
   if(!valid)continue;
   // If the proof line follows the recorded game, annotate its first move.
   let first=start.children[0]&&equalMove(start.children[0].move,moves[0])?start.children[0]:null;
   let node=first;
   if(!existing){
     try{const added=history.addAnalysisLine(start,d.pv.join(' '),{preserveRecordedTail:true,notify:false});
       if(!added.alternative)continue;node=added.node; if(added.changed)count++;
     }catch{continue;}
   }
   if(!node)continue;
   if(first&&first!==node&&!first.commentsAfter.includes(d.comment)){first.commentsAfter.push(d.comment);count++;}
   if(!node.commentsAfter.includes(d.comment)){node.commentsAfter.push(d.comment);count++;}
 }
 history.current=selected;
 if(count)history.render();
 return count;
}

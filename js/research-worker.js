import {initializeTablebase} from './verified-tablebase.js';
import {ResearchSession} from './research-session.js';
import {researchSaveKey,restoreCheckpoint,saveKnowledge,restoreMatching} from './research-knowledge.js';
let running=false,stop=false;
const sleep=()=>new Promise(r=>setTimeout(r,0));
self.onmessage=async e=>{
 const d=e.data||{};if(d.type==='pause'){stop=true;return;}
 if(d.type!=='start'||running)return;
 running=true;stop=false;
 const send=(type,extra={})=>self.postMessage({id:d.id,type,...extra});
 try{
   await initializeTablebase();
   const key=await researchSaveKey(d.states),saved=await restoreCheckpoint(key);
   // Recheck old certificate; do not silently discard it on corruption.
   const session=new ResearchSession(d.states,saved);
   if(!saved)await restoreMatching(session);
   if(d.inspect){send('done',{rows:session.results(true),elapsed:session.elapsed,target:saved?.target||1,calls:0,inspect:true});return;}
   const seen=new Set(),budget=Math.max(1,Math.min(1800000,Number(d.budgetMs)||300000)),target=saved?.target>session.elapsed?saved.target:session.elapsed+budget;
   let last=0,lastSave=0;
   async function report(final=false){
     if(final||performance.now()-lastSave>3000){
       await saveKnowledge(key,{...session.checkpoint(),target},seen);lastSave=performance.now();
     }
     const rows=session.results(final);
     send(final?'done':'progress',{rows,elapsed:session.elapsed,target,calls:session.solver.calls,paused:stop,blocked:session.blocked});
   }
   await report();
   while(!stop&&!session.blocked&&!session.complete&&session.elapsed<target&&session.candidates.length){
     session.step(Math.max(1,Math.min(40,target-session.elapsed)));
     if(performance.now()-last>1000){await report();last=performance.now();}
     await sleep();
   }
   await report(true);
 }catch(err){send('error',{error:String(err?.message||err)});}
 finally{running=false;}
};

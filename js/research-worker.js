import {researchDiscoveries} from './research-notation.js';
import {initializeTablebase} from './verified-tablebase.js';
import {ResearchSession} from './research-session.js';
import {researchSaveKey,restoreCheckpoint,saveKnowledge,restoreMatching} from './research-knowledge.js';
let running=false,stop=false;
// MessageChannel yields to control messages without background timer nesting.
const sleep=()=>new Promise(r=>{const ch=new MessageChannel();ch.port1.onmessage=()=>{ch.port1.close();ch.port2.close();r();};ch.port2.postMessage(0);});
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
   if(d.inspect||d.resumeOnly&&saved&&saved.elapsed>=saved.target){const rows=session.results(true);send('done',{rows,discoveries:researchDiscoveries(session.roots,rows,session.solver),elapsed:session.elapsed,originElapsed:saved?.originElapsed||0,target:saved?.target||1,calls:0,inspect:!!d.inspect});return;}
   const seen=new Set(),budget=Math.max(1,Math.min(1800000,Number(d.budgetMs)||300000)),continuing=saved?.target>session.elapsed,target=continuing?saved.target:session.elapsed+budget,originElapsed=continuing?saved.originElapsed||0:session.elapsed;
   const base=session.elapsed,started=performance.now(),time=()=>Math.min(target,base+performance.now()-started);
   let last=0,lastSave=0;
   async function report(final=false){
     session.elapsed=time();
     if(final||performance.now()-lastSave>3000){
       await saveKnowledge(key,{...session.checkpoint(),target,originElapsed},seen);lastSave=performance.now();
     }
     const rows=session.results(final);
     send(final?'done':'progress',{rows,discoveries:final?researchDiscoveries(session.roots,rows,session.solver):undefined,elapsed:session.elapsed,target,originElapsed,calls:session.solver.calls,paused:stop,blocked:session.blocked});
   }
   await report();
   while(!stop&&!session.blocked&&!session.complete&&time()<target&&session.candidates.length){
     session.step(Math.max(1,Math.min(40,target-time())));session.elapsed=time();
     if(performance.now()-last>1000){await report();last=performance.now();}
     await sleep();
   }
   await report(true);
 }catch(err){send('error',{error:String(err?.message||err)});}
 finally{running=false;}
};

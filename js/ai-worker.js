/** Persistent worker: load verified bases once; only one active search. */
import {analyzeProgressively,gradeFromAnalysis,reviewPosition} from './ai.js';
import {initializeRust} from './rust-engine.js';
import {initializeTablebase} from './verified-tablebase.js';
let latest=null,running=false;
const ready=initializeTablebase().then(()=>{self.postMessage({type:'ready'});return null;}).catch(err=>String(err?.message||err));
async function pump(){
 if(running)return;running=true;
 try{
   const failure=await ready;
   while(latest){
     const d=latest,valid=()=>latest===d;
     if(failure){self.postMessage({id:d.id,error:'Эндшпильные базы: '+failure});if(valid())latest=null;continue;}
     try{
       const backend=d.opts?.engine==='rust'?await initializeRust():null;
       if(!valid())continue;
       const progress=phase=>data=>{if(valid())self.postMessage({id:d.id,type:'progress',phase,...data});};
       if(d.type==='review'){
         const review=reviewPosition(d.state,d.after,d.opts,progress('review'),d.playedMove,d.tacticalContext,backend);
         if(valid())self.postMessage({id:d.id,review});
       }else{
         if(!d.skipAnalysis){
           const result=await analyzeProgressively(d.state,d.opts,progress('analysis'),result=>{if(valid())self.postMessage({id:d.id,type:'partial',result});},()=>!valid(),backend,{live:true,checkpoint:d.checkpoint});
           if(valid()&&result)self.postMessage({id:d.id,result});
         }
         if(valid()&&d.before){
           const r=await analyzeProgressively(d.before,d.gradeOpts,progress('grade'),null,()=>!valid(),backend);
           if(valid()&&r)self.postMessage({id:d.id,grade:gradeFromAnalysis(d.before,d.state,r)});
         }
       }
     }catch(err){if(valid())self.postMessage({id:d.id,error:String(err?.message||err)});}
     if(valid())latest=null;
   }
 }finally{running=false;if(latest)pump();}
}
self.onmessage=e=>{
 const d=e.data||{};
 if(d.type==='cancel'){latest=null;self.postMessage({type:'cancelAck',cancelId:d.cancelId});return;}
 if(!['analyze','review'].includes(d.type))return;
 latest=d;pump();
};

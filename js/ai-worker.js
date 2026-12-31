/** Persistent worker: load verified bases once; only one active search. */
import {analyzeBot,analyzeProgressively,gradeFromAnalysis,reviewPosition} from './ai.js';
import {initializeEngineBook,bookEligible} from './engine-book.js';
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
       const progress=phase=>data=>{if(valid())self.postMessage({id:d.id,type:'progress',phase,...data});};
       if(d.type==='bot'){
         const book=d.opts?.openingBook!==false&&bookEligible(d.state)?await initializeEngineBook().catch(()=>null):null;
         if(!valid())continue;
         const result=analyzeBot(d.state,d.opts,progress('bot'),book);
         if(valid())self.postMessage({id:d.id,result});
       }else if(d.type==='review'){
         const review=reviewPosition(d.state,d.after,d.opts,progress('review'),d.playedMove,d.tacticalContext);
         if(valid())self.postMessage({id:d.id,review});
       }else{
         if(!d.skipAnalysis){
           const result=await analyzeProgressively(d.state,d.opts,progress('analysis'),result=>{if(valid())self.postMessage({id:d.id,type:'partial',result});},()=>!valid(),true);
           if(valid()&&result)self.postMessage({id:d.id,result});
         }
         if(valid()&&d.before){
           const r=await analyzeProgressively(d.before,d.gradeOpts,progress('grade'),null,()=>!valid());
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
 if(!['analyze','review','bot'].includes(d.type))return;
 latest=d;pump();
};

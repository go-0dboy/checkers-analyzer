/** The only search worker: pinned Russian Draughts JS 0.4.1. */
import { analyze, gradeMove, reviewPosition } from './ai.js';
import { initializeTablebase } from './verified-tablebase.js';
// Keep initialization alive while the user changes positions. Only the most
// recent request is allowed to run after both verified bases are available.
let latest=null;
const ready=initializeTablebase().then(()=>{
  self.postMessage({type:'ready'});
  return null;
}).catch(err=>String(err?.message||err));
self.onmessage=async e=>{
  const d=e.data||{};
  if(d.type==='cancel'){latest=null;return;}
  if(!['analyze','review'].includes(d.type))return;
  latest=d;
  const failure=await ready;
  if(latest!==d)return;
  if(failure){self.postMessage({id:d.id,error:'Эндшпильные базы: '+failure});return;}
  try{
    const progress=phase=>data=>self.postMessage({id:d.id,type:'progress',phase,...data});
    if(d.type==='review'){
      self.postMessage({id:d.id,review:reviewPosition(d.state,d.after,d.opts,progress('review'))});return;
    }
    if(!d.skipAnalysis)self.postMessage({id:d.id,result:analyze(d.state,d.opts,null,progress('analysis'))});
    if(d.before)self.postMessage({id:d.id,grade:gradeMove(d.before,d.state,d.gradeOpts,progress('grade'))});
  }catch(err){self.postMessage({id:d.id,error:String(err?.message||err)});}
};

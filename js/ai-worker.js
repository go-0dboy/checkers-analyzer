/** The only search worker: pinned Russian Draughts JS 0.4.1. */
import { analyze, gradeMove } from './ai.js';
import { initializeTablebase, installDense4, clearDense4 } from './verified-tablebase.js';
const ready=initializeTablebase().then(ok=>{self.postMessage({type:'tb-small',ok});return ok;});
let queue=Promise.resolve();
self.onmessage=e=>{
  const d=e.data||{};
  queue=queue.then(async()=>{
    if(d.cmd==='tb4-load'){clearDense4();await installDense4(d.blob);self.postMessage({type:'tb4-ready',token:d.token});return;}
    if(d.cmd==='tb4-clear'){clearDense4();return;}
    if(d.type==='analyze'||d.type==='grade'){
      await ready;
      if(d.type==='analyze')self.postMessage({id:d.id,result:analyze(d.state,d.opts)});
      else self.postMessage({id:d.id,grade:gradeMove(d.before,d.after,d.opts)});
    }
  }).catch(err=>self.postMessage({id:d.id,error:String(err?.message||err),token:d.token,type:d.cmd==='tb4-load'?'tb4-error':undefined}));
};

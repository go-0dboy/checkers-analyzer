/** All analysis runs in the worker; only verified native tablebases are probed. */
import { analyze, gradeMove, setWeights } from './ai.js';
import { initializeTablebase, installDense4 } from './verified-tablebase.js';
let ready=initializeTablebase(),queue=Promise.resolve();
self.onmessage=(e)=>{
  const d=e.data||{};
  queue=queue.then(async()=>{
    if(d.cmd==='weights'){setWeights(d.weights);return;}
    if(d.cmd==='tb4-load'){await installDense4(d.blob);self.postMessage({type:'tb4-ready'});return;}
    if(d.type==='analyze'||d.type==='grade'){
      await ready;
      if(d.type==='analyze')self.postMessage({id:d.id,result:analyze(d.state,d.opts,d.extra)});
      else self.postMessage({id:d.id,grade:gradeMove(d.before,d.after,d.opts)});
    }
  }).catch(err=>self.postMessage({id:d.id,error:String(err?.message||err),type:d.cmd==='tb4-load'?'tb4-error':undefined}));
};

// Only the native service loads this page. Computation is the shared worker,
// not a second engine or a foreground Activity dependency.
const bridge=globalThis.ResearchHost;
let worker=null,requestedPause=false;
globalThis.pauseResearch=()=>{requestedPause=true;worker?.postMessage({type:'pause'});};
try{
  const job=JSON.parse(bridge.job());
  worker=new Worker('/js/research-worker.js',{type:'module'});
  worker.onmessage=e=>bridge.update(JSON.stringify(e.data));
  worker.onerror=e=>bridge.update(JSON.stringify({type:'error',error:e.message||'Ошибка воркера'}));
  worker.postMessage({...job,id:1,type:'start'});
  if(requestedPause||bridge.paused())globalThis.pauseResearch();
}catch(e){bridge?.update(JSON.stringify({type:'error',error:String(e?.message||e)}));}

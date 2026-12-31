let worker=null,seq=0;const pending=new Map();
function ensure(){
 if(worker)return worker;
 const w=new Worker('js/rdg-library-worker.js',{type:'module'});worker=w;
 w.onmessage=e=>{const m=e.data;if(m.indexProgress){document.dispatchEvent(new CustomEvent('rdg:index-progress',{detail:m.indexProgress}));return;}const p=pending.get(m.id);if(!p)return;if(m.progress){p.progress?.(m.progress);return;}pending.delete(m.id);if(m.error)p.reject(Error(m.error));else p.resolve(m.value);};
 w.onerror=e=>{for(const p of pending.values())p.reject(Error(e.message||'Ошибка библиотеки RDG'));pending.clear();w.terminate();worker=null;};return w;
}
export function rdgRequest(type,data={},progress=null){return new Promise((resolve,reject)=>{const w=ensure(),id=++seq;pending.set(id,{resolve,reject,progress});try{w.postMessage({type,...data,id});}catch(e){pending.delete(id);reject(e);}});}
export function cancelRDG(){worker?.postMessage({type:'cancel'});}

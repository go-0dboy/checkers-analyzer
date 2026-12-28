import {stateToFEN,moveToString} from './rules.js';
import {normalizeAnalysisOptions} from './analysis-options.js';
import {RUST_REV,historyIdentity} from './rust-engine.js';
export const ANALYSIS_REV='rd041-r19-live1';
export function positionKey(s){return stateToFEN(s)+'|'+(s.reversiblePly||0);}
export function optionKey(o){const n=normalizeAnalysisOptions(o);return [n.engine==='rust'?RUST_REV:ANALYSIS_REV,n.depth,n.timeMs,n.lines,n.hashMb].join(':');}
export function analysisKey(s,o){return positionKey(s)+'|'+optionKey(o)+(o.engine==='rust'?'|'+historyIdentity(s):'');}
export function gradeKey(before,after,o){return positionKey(before)+'>'+positionKey(after)+'|'+optionKey(o)+(o.engine==='rust'?'|'+historyIdentity(before)+'>'+historyIdentity(after):'');}
export class LruCache{
  constructor(max=1200){this.max=max;this.map=new Map();}
  has(k){return this.map.has(k);}
  get(k){if(!this.map.has(k))return undefined;const v=this.map.get(k);this.map.delete(k);this.map.set(k,v);return v;}
  set(k,v){this.map.delete(k);this.map.set(k,v);while(this.map.size>this.max)this.map.delete(this.map.keys().next().value);}
  delete(k){this.map.delete(k);}
  // Bounded best-effort local persistence: no user games or preferences
  // are modified. Works even when a WebView is recreated; quota failures
  // leave the in-memory cache intact.
  restore(storage,name){
    try{const entries=JSON.parse(storage.getItem(name)||'[]');if(Array.isArray(entries))for(const entry of entries.slice(-this.max)){
      if(Array.isArray(entry)&&entry.length===2&&typeof entry[0]==='string'&&entry[1]&&typeof entry[1]==='object')this.set(entry[0],entry[1]);
    }}catch{}
  }
  persist(storage,name,maxEntries=64,maxChars=600000){
    try{const entries=[];let size=2;for(const entry of [...this.map].reverse()){
      if(entries.length>=maxEntries)break;
      const value=JSON.stringify(entry);if(size+value.length+1>maxChars)continue;
      entries.unshift(value);size+=value.length+1;
    }storage.setItem(name,'['+entries.join(',')+']');}catch{}
  }
}
export const isFinishedAnalysis=r=>!!r&&(r.exact||r.over||r.depth>0&&['depth','time','tablebase','terminal','search-outcome'].includes(r.stopReason));
export function analysisWatchdogMs(job){
 const remaining=job.skip?0:job.opts.timeMs;
 const grade=job.needGrade?job.gradeOpts.timeMs:0;
 return Math.max(15000,remaining+grade+5000);
}
export function mainLine(root){const out=[root];while(out[out.length-1].children[0])out.push(out[out.length-1].children[0]);return out;}
export async function reviewKey(nodes,opts,mode){
 const text=nodes.map(n=>positionKey(n.state)+(n.move?'|'+moveToString(n.move).replace(/x/g,':'):'')).join('\n')+'|'+optionKey(opts)+'|'+mode;
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
 return (opts.engine==='rust'?RUST_REV:ANALYSIS_REV)+':'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}

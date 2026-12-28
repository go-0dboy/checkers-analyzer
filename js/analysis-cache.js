import {stateToFEN,moveToString} from './rules.js';
import {normalizeAnalysisOptions} from './analysis-options.js';
export const ANALYSIS_REV='rd042-rules3-r21-constrained';
export function positionKey(s){return stateToFEN(s)+'|'+(s.reversiblePly||0);}
export function optionKey(o){const n=normalizeAnalysisOptions(o);return [ANALYSIS_REV,n.depth,n.timeMs,n.lines,n.hashMb,n.evalModel].join(':');}
export function analysisKey(s,o){return positionKey(s)+'|'+optionKey(o);}
export function gradeKey(before,after,o){return positionKey(before)+'>'+positionKey(after)+'|'+optionKey(o);}
export class LruCache{
  constructor(max=1200){this.max=max;this.map=new Map();}
  has(k){return this.map.has(k);}
  get(k){if(!this.map.has(k))return undefined;const v=this.map.get(k);this.map.delete(k);this.map.set(k,v);return v;}
  set(k,v){this.map.delete(k);this.map.set(k,v);while(this.map.size>this.max)this.map.delete(this.map.keys().next().value);}
  delete(k){this.map.delete(k);}
}
export function mainLine(root){const out=[root];while(out[out.length-1].children[0])out.push(out[out.length-1].children[0]);return out;}
export async function reviewKey(nodes,opts,mode){
 const text=nodes.map(n=>positionKey(n.state)+(n.move?'|'+moveToString(n.move).replace(/x/g,':'):'')).join('\n')+'|'+optionKey(opts)+'|'+mode;
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
 return ANALYSIS_REV+':'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}

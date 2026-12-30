import {stateToFEN,moveToString} from './rules.js';
import {adjudicationKey} from './adjudication.js';
import {normalizeAnalysisOptions} from './analysis-options.js';
export const ANALYSIS_REV='rd042-rules2-r35-adjudication';
export function positionKey(s){return stateToFEN(s)+'|'+(s.reversiblePly||0)+'|'+(s.repetitionKeys||[]).map(k=>k.join('.')).join(',')+'|'+adjudicationKey(s);}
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
export async function reviewKey(nodes,opts,mode,legacy=false){
 const revision=legacy?'rd042-rules3-r22-stable':ANALYSIS_REV;
 const pk=legacy?s=>stateToFEN(s)+'|'+(s.reversiblePly||0):positionKey;
 const text=nodes.map(n=>pk(n.state)+(n.move?'|'+moveToString(n.move).replace(/x/g,':'):'')).join('\n')+'|'+optionKey(opts).replace(ANALYSIS_REV,revision)+'|'+mode;
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
 return revision+':'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}

const reviewHash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('');
export async function reviewPositionKey(state,opts){
 return 'rd042-rules2-r42-position:'+await reviewHash(ANALYSIS_REV+'|'+normalizeAnalysisOptions(opts).evalModel+'|'+positionKey(state));
}
export async function reviewGradeKey(position,played,context){
 return 'rd042-rules2-r44-grade:'+await reviewHash(position+'|'+(played?moveToString(played).replace(/x/g,':'):'end')+'|'+JSON.stringify(context??null));
}

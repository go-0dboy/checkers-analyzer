import rd from './vendor/rd-engine.js';
import {RULES,stateKey,nextContext,tablebaseBounds} from './research-rules.js';
import {TB_ID} from './verified-tablebase.js';
const pred=(b,t)=>b[0]>=t?1:b[1]<t?-1:0;
export const proofKey=(p,c,t)=>stateKey(p,c)+String.fromCharCode(t);
export class ProofStore{
 constructor(max=50000,maxBytes=8*1024*1024){this.max=max;this.maxBytes=maxBytes;this.map=new Map();this.pins=new Set();this.sweeps=0;this.evicted=0;this.bytes=0;this.peakBytes=0;this.full=false;}
 // Conservative accounting of JS strings and container overhead;
 // not a portable measurement of V8/Android process RSS.
 weight(k,v){return 192+2*k.length+v.deps.reduce((n,x)=>n+64+2*x.length,0);}
 canAdd(k,v){return this.map.size<this.max&&this.bytes+this.weight(k,v)<=this.maxBytes;}
 add(k,v){if(this.map.has(k))return true;if(!this.canAdd(k,v)){this.full=true;return false;}this.map.set(k,v);this.bytes+=this.weight(k,v);this.peakBytes=Math.max(this.peakBytes,this.bytes);return true;}
 pin(k){if(this.map.has(k))this.pins.add(k);}
 reachable(){
   const keep=new Set(),todo=[...this.pins];
   for(let k;(k=todo.pop())!==undefined;){if(keep.has(k))continue;const f=this.map.get(k);if(!f)throw Error('missing proof dependency');keep.add(k);todo.push(...f.deps);}
   return keep;
 }
 snapshot(){const keep=this.reachable();return {schema:3,rules:RULES,tablebase:TB_ID,pins:[...this.pins],facts:[...keep].map(k=>[k,this.map.get(k)])};}
 compact(){
   const keep=this.reachable();
   let gone=0;for(const k of this.map.keys())if(!keep.has(k)){this.bytes-=this.weight(k,this.map.get(k));this.map.delete(k);gone++;}
   this.sweeps++;this.evicted+=gone;this.full=false;return gone;
 }
 dump(){return {schema:3,rules:RULES,tablebase:TB_ID,pins:[...this.pins],facts:[...this.map]};}
 load(x){
   if(x.schema!==3||x.rules!==RULES||x.tablebase!==TB_ID)throw Error('different proof rules');
   if(x.facts.length>this.max)throw Error('capacity');
   this.map=new Map();this.bytes=0;this.full=false;for(const [k,v] of x.facts)if(!this.add(k,v))throw Error('byte capacity');this.pins=new Set(x.pins);
   // Imported facts must be independently verified at roots before use.
 }
}
export class Solver{
 constructor(tb,store=new ProofStore()){this.tb=tb;this.store=store;this.eval=rd.createDefaultEvaluator();this.lists=Array.from({length:130},()=>new rd.MoveList());this.calls=0;this.hits=0;this.leaves=0;this.limitHits=0;}
 direct(p,c,l){rd.generateAllMoves(p,p.sideToMove,l);return tablebaseBounds(p,c,this.tb,l.count);}
 slice(p,c,t,h,ms){
   this.deadline=performance.now()+ms;this.abort=false;this.unknown=new Map();this.unknownBytes=0;return this.solve(p,c,t,h,0);
 }
 solve(p,c,t,h,d){
   if((++this.calls&63)===0&&performance.now()>=this.deadline)this.abort=true;
   if(this.abort)return 0;
   const k=proofKey(p,c,t),f=this.store.map.get(k);if(f){this.hits++;return f.v;}
   const l=this.lists[d],a=this.direct(p,c,l);
   if(a){const r=pred(a.bounds,t);if(r){this.leaves++;return r;}
     // Ambiguous referee decision: do not search beyond it as though
     // that decision was absent. Bounds remain unknown where necessary.
     if(a.reason==='6.1.8.5-exception')return 0;
   }
   if(!h||d>=128)return 0;
   if(this.store.full||this.store.map.size>=this.store.max){this.store.full=true;this.limitHits++;this.abort=true;return 0;}
   if((this.unknown.get(k)??-1)>=h)return 0;
   const moves=[];for(let i=0;i<l.count;i++){
     const lo=l.lo[i],hi=l.hi[i],cc=nextContext(p,c,lo,hi);
     const fact=this.store.map.get(proofKey(p,cc,1-t));
     const value=fact?-fact.v*1e6:-this.eval(p);p.undoMove();moves.push({lo,hi,value});
   }
   moves.sort((a,b)=>b.value-a.value);
   let maybe=false;const deps=[];
   for(const {lo,hi} of moves){
     const cc=nextContext(p,c,lo,hi),ck=proofKey(p,cc,1-t);
     let r;try{r=this.solve(p,cc,1-t,h-1,d+1);}finally{p.undoMove();}
     if(r===-1){
       if(this.store.full||this.store.map.size>=this.store.max){this.store.full=true;this.limitHits++;this.abort=true;return 0;}
       if(!this.store.add(k,{v:1,lo,hi,deps:this.store.map.has(ck)?[ck]:[]})){this.abort=true;this.limitHits++;return 0;}return 1;
     }
     if(!r)maybe=true;else if(this.store.map.has(ck))deps.push(ck);
     if(this.abort)return 0;
   }
   if(!maybe){
     if(this.store.full||this.store.map.size>=this.store.max){this.store.full=true;this.limitHits++;this.abort=true;return 0;}
     if(!this.store.add(k,{v:-1,deps:[...new Set(deps)]})){this.abort=true;this.limitHits++;return 0;}return -1;
   }
   if(this.unknown.has(k))this.unknown.set(k,h);else if(this.unknownBytes+64+2*k.length<=2*1024*1024){this.unknown.set(k,h);this.unknownBytes+=64+2*k.length;}return 0;
 }
 interval(p,c,verify=false){
   const l=new rd.MoveList(),a=this.direct(p,c,l),bounds=a?.bounds||[-1,1];
   if(bounds[0]===bounds[1])return bounds;
   const v=t=>verify?this.verify(p,c,t):this.store.map.get(proofKey(p,c,t))?.v||0;
   const x=v(0),y=v(1),lo=Math.max(bounds[0],y===1?1:x===1?0:-1),hi=Math.min(bounds[1],x===-1?-1:y===-1?0:1);
   if(lo>hi)throw Error('contradictory proof');return [lo,hi];
 }
 verify(p,c,t,cache=new Map(),active=new Set()){
   const k=proofKey(p,c,t);if(cache.has(k))return cache.get(k);
   const l=new rd.MoveList(),a=this.direct(p,c,l);
   if(a){const r=pred(a.bounds,t);if(r)return r;if(a.reason==='6.1.8.5-exception')return 0;}
   const f=this.store.map.get(k);if(!f)return 0;
   if(active.has(k)||![-1,1].includes(f.v))throw Error('invalid proof');
   active.add(k);let found=false;const deps=new Set();
   try{
     for(let i=0;i<l.count;i++){
       if(f.v===1&&(l.lo[i]!==f.lo||l.hi[i]!==f.hi))continue;
       found=true;const cc=nextContext(p,c,l.lo[i],l.hi[i]),ck=proofKey(p,cc,1-t);
       let r;try{r=this.verify(p,cc,1-t,cache,active);if(this.store.map.has(ck))deps.add(ck);}finally{p.undoMove();}
       if(r!==-f.v)throw Error('invalid certificate '+k);
     }
     if(!found||deps.size!==new Set(f.deps).size||f.deps.some(x=>!deps.has(x)))throw Error('invalid dependency');
     cache.set(k,f.v);return f.v;
   }finally{active.delete(k);}
 }
}

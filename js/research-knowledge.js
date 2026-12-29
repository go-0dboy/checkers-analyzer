import {idbGetMany,idbBulkPut,idbGet} from './idb.js';
import {RULES} from './research-rules.js';
import {TB_ID} from './verified-tablebase.js';
import {ProofStore,proofKey} from './research-proof.js';
import {allFacts,verifyResearchImport} from './research-session.js';
const prefix='research-fact:'+RULES+':'+TB_ID+':';
export const researchSaveKey=async states=>{
 const input=JSON.stringify(states.map(s=>[s.board,s.turn]));
 const b=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input)));
 return 'research-session:'+RULES+':'+Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
};
export async function restoreCheckpoint(key){return (await idbGet('kv',key))?.value||null;}
export async function saveKnowledge(key,checkpoint,seen){
 const delta=checkpoint.graph.facts.filter(([k,v])=>!seen.has(k));
 const prior=await idbGetMany('kv',delta.map(([k])=>prefix+k));
 await idbBulkPut('kv',[{key,value:checkpoint},...delta.flatMap(([k,v],i)=>prior[i]?[]:[{key:prefix+k,value:v}])]);
 for(const [k] of delta)seen.add(k);
}
// Fetch a graph rooted only at the current line's exact historical keys.
// An incomplete or corrupt global graph is never authoritative.
export async function restoreMatching(session){
 const rootKeys=new Set();allFacts(session.roots,(p,c,t)=>rootKeys.add(proofKey(p,c,t)));
 const imported=new ProofStore(session.store.max,session.store.maxBytes),visited=new Set(),todo=[...rootKeys];
 while(todo.length){
   const batch=[];while(todo.length&&batch.length<128){const k=todo.pop();if(!visited.has(k)){visited.add(k);batch.push(k);}}
   if(visited.size>60000)return 0;
   const records=await idbGetMany('kv',batch.map(k=>prefix+k));
   for(let i=0;i<batch.length;i++){
     const f=records[i]?.value;if(!f)continue;
     if(!Array.isArray(f.deps)||![-1,1].includes(f.v)||!imported.add(batch[i],f))return 0;
     if(rootKeys.has(batch[i]))imported.pin(batch[i]);
     for(const k of f.deps)if(!visited.has(k))todo.push(k);
   }
 }
 if(!imported.map.size)return 0;
 try{verifyResearchImport(session.store,session.solver,session.roots,imported.dump());return imported.map.size;}
 catch{return 0;}
}

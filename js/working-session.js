import {idbGet,idbPut} from './idb.js';
import {getLegalMoves,makeMove,toPosition,cloneState} from './rules.js';
const KEY='ru-checkers-analyzer:working-session-v1',DBKEY='working-session-v1';
let latest=0,queued=null,writing=false;
export function nodePath(node){const path=[];for(let n=node;n?.parent;n=n.parent)path.push(n.parent.children.indexOf(n));return path.reverse();}
export function resolvePath(root,path){let n=root;for(const i of path||[]){if(!Number.isInteger(i)||i<0||!n.children[i])return root;n=n.children[i];}return n;}
const same=(a,b)=>Array.isArray(b?.path)&&Array.isArray(b?.captures)&&a.path.join(',')===b.path.join(',')&&a.captures.join(',')===b.captures.join(',');
export function encodeSession(history,headers,ui={}){
 const children=n=>n.children.map(c=>({move:c.move,commentsBefore:c.commentsBefore.slice(),commentsAfter:c.commentsAfter.slice(),annotation:c.annotation,children:children(c)}));
 return {version:1,updatedAt:latest=Math.max(Date.now(),latest+1),rootState:cloneState(history.root.state),tree:children(history.root),headers:{...headers},cursor:nodePath(history.current),...JSON.parse(JSON.stringify(ui))};
}
export function decodeSession(value){
 if(value?.version!==1||!Array.isArray(value.tree)||!value.rootState||!value.headers||typeof value.headers!=='object')throw Error('Некорректная сохранённая партия');
 const root=cloneState(value.rootState);toPosition(root);
 if(!Number.isInteger(root.plies)||root.plies<0)throw Error('Номер хода повреждён');
 let count=0;
 const build=(list,state,depth=0)=>{
   if(!Array.isArray(list)||depth>1500)throw Error('Некорректное дерево партии');
   const legal=getLegalMoves(state);
   return list.map(n=>{
     if(++count>100000)throw Error('Слишком большое дерево партии');
     const move=legal.find(m=>same(m,n.move));if(!move)throw Error('Недопустимый ход в сохранённой партии');
     const next=makeMove(state,move);
     return {move,state:next,commentsBefore:Array.isArray(n.commentsBefore)?n.commentsBefore.map(String):[],commentsAfter:Array.isArray(n.commentsAfter)?n.commentsAfter.map(String):[],annotation:String(n.annotation||''),children:build(n.children,next,depth+1)};
   });
 };
 return {...value,rootState:root,tree:build(value.tree,root)};
}
async function flush(){
 if(writing)return;writing=true;
 try{while(queued){const next=queued;queued=null;try{await idbPut('kv',{key:DBKEY,value:next.value});}catch(e){if(!next.local)next.onError?.(e);}}}
 finally{writing=false;}
}
// Small games are journaled synchronously even if Android immediately kills
// the Activity. A second durable snapshot supports large games and recovery.
export function saveSession(value,onError){
 let local=false;try{localStorage.setItem(KEY,JSON.stringify(value));local=true;}catch{}
 queued={value,local,onError};flush();
}
export async function readSession(){
 let local=null,remote=null;
 try{local=JSON.parse(localStorage.getItem(KEY));}catch{}
 try{remote=await Promise.race([idbGet('kv',DBKEY).then(r=>r?.value),new Promise((_,reject)=>setTimeout(()=>reject(Error('Хранилище не ответило, сохранённая копия не заменена')),2000))]);}catch(e){throw e;}
 const candidates=[local,remote].filter(x=>x?.version===1).sort((a,b)=>b.updatedAt-a.updatedAt);let error;
 for(const next of candidates){try{const decoded=decodeSession(next);latest=Math.max(latest,next.updatedAt||0);return decoded;}catch(e){error=e;}}
 if(error)throw error;return null;
}

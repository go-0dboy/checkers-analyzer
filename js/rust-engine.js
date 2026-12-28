/** Real Rust v1.11.1 WASM backend, ABI 3. Only the selected worker loads it. */
import {getLegalMoves,makeMove,encode,stateToFEN} from './rules.js';
export const RUST_NAME='Russian Draughts Classic 1.11.1';
export const RUST_REV='rdclassic1111-wasm3-live1';

const sq=i=>Math.floor(i/8)*4+Math.floor((i%8)/2);
export function moveSpec(move){
  let mask=0;
  for(const i of move.captures)mask=(mask|(1<<sq(i)))>>>0;
  return [sq(move.from),sq(move.to),mask];
}
export function boardSpec(state){
  let w=0,b=0,k=0;
  if(state.board?.length!==64||!['w','b'].includes(state.turn))throw new Error('Некорректная позиция Rust');
  for(let i=0;i<64;i++){
    const p=state.board[i];
    if(!p)continue;
    if(!['w','W','b','B'].includes(p)||((i%8+Math.floor(i/8))%2))throw new Error('Некорректная фигура Rust');
    const bit=1<<sq(i);
    if(p.toLowerCase()==='w')w|=bit;else b|=bit;
    if(p===p.toUpperCase())k|=bit;
  }
  return [w>>>0,b>>>0,k>>>0,state.turn==='w'?0:1];
}
const key=a=>a.join(':');
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
export function engineHistory(node,opts){
  if(!node||opts.engine!=='rust')return node?.state;
  let n=node;const moves=[];
  while(n.parent){moves.push(n.move);n=n.parent;}
  return {...node.state,rustHistory:{start:n.state,moves:moves.reverse()}};
}
export function historyIdentity(state){
  const h=state.rustHistory;
  return h?[boardSpec(h.start).join(','),...h.moves.map(m=>key(moveSpec(m)))].join(';'):'fresh';
}
// Both evaluators use 100 units per man. Rust's terminal score band is
// mapped to the UI's *unverified search* band, never to a proven WDL/DTM.
export function rustScore(score){
  return Math.abs(score)>=29000?Math.sign(score)*(100000-(30000-Math.min(30000,Math.abs(score)))):score;
}
export function rustBackend(exports,bridge={hook:null}){
  const e=exports;
  const abi=e.rd_abi();
  if(![2,3].includes(abi)||!(e.memory instanceof WebAssembly.Memory))throw new Error('Несовместимый Rust ABI');
  let hash=0;
  const requireOk=(x,msg)=>{if(x!==1)throw new Error(msg);};
  function result(){
    const n=e.rd_result_len(),p=e.rd_result_ptr();
    if(n>4096||p%4||p+n*4>e.memory.buffer.byteLength)throw new Error('Некорректный ответ Rust');
    return Array.from(new Uint32Array(e.memory.buffer,p,n));
  }
  function prepare(state,opts){
    if(hash!==opts.hashMb){requireOk(e.rd_configure(opts.hashMb),'Не удалось создать Rust-движок');hash=opts.hashMb;}
    const h=state.rustHistory;
    requireOk(e.rd_reset(...boardSpec(h?.start||state),Math.min(255,(h?.start||state).reversiblePly||0)),'Rust: неверная начальная позиция');
    for(const m of h?.moves||[])requireOk(e.rd_play(...moveSpec(m)),'Rust: несовместимая история партии');
    requireOk(e.rd_board(),'Rust: ошибка проверки позиции');
    if(!same(result(),boardSpec(state)))throw new Error('Rust: история не совпала с позицией');
    if(e.rd_clock()!==Math.min(255,state.reversiblePly||0))throw new Error('Rust: история не совпала со счётчиком обратимых полуходов');
    requireOk(e.rd_legal(),'Rust: ошибка генератора ходов');
    const a=result(),rust=new Set();
    if(a.length%3)throw new Error('Rust: неверный формат ходов');
    for(let i=0;i<a.length;i+=3)rust.add(key(a.slice(i,i+3)));
    const js=new Set(getLegalMoves(state).map(m=>key(moveSpec(m))));
    if(rust.size!==js.size||[...js].some(k=>!rust.has(k)))throw new Error('Rust и JS: различие легальных ходов '+stateToFEN(state)+'; только Rust: '+[...rust].filter(k=>!js.has(k)).join(',')+'; только JS: '+[...js].filter(k=>!rust.has(k)).join(','));
    return {
      canProbe:abi>=3,
      set progressHook(fn){bridge.hook=fn;},
      staticRoot(move){
        const score=e.rd_eval(...moveSpec(move));
        if(score===-2147483648)throw new Error('Rust: неверный корневой ход');
        return rustScore(score);
      },
      searchRoot(move,depth,left,alpha){
        requireOk(e.rd_search(...moveSpec(move),depth,Math.max(1,Math.min(20000,Math.floor(left))),Number.isInteger(alpha)?alpha:-2147483648),'Rust: ошибка поиска');
        const a=result();
        const header=abi>=3?6:4;
        if(a.length<header||(a.length-header)%3)throw new Error('Rust: неверный формат PV');
        const pv=[];let s=state;
        for(let i=header;i<a.length&&pv.length<32;i+=3){
          const wanted=key(a.slice(i,i+3));
          const m=i===header&&key(moveSpec(move))===wanted?move:getLegalMoves(s).find(m=>key(moveSpec(m))===wanted);
          if(!m)break;
          pv.push(encode(s,m));s=makeMove(s,m);
        }
        if(!pv.length)pv.push(encode(state,move));
        return {score:rustScore(a[0]|0),rawScore:a[0]|0,completed:a[1]===depth,exact:a[1]===depth&&(abi<3||a[4]===1),
          stopReason:abi>=3?['completed','time','node-limit','interrupted','history-limit','search-outcome'][a[5]]:undefined,
          pv,nodes:a[2]+a[3]*4294967296,tbHits:0};
      },
      release(){bridge.hook=null;}
    };
  }
  return {prepare};
}
export async function instantiateRust(bytes){
  const bridge={hook:null};
  const {instance}=await WebAssembly.instantiate(bytes,{env:{rd_now_ms:()=>performance.now(),rd_progress:(lo,hi)=>bridge.hook?.((lo>>>0)+(hi>>>0)*4294967296)}});
  return {backend:rustBackend(instance.exports,bridge),abi:instance.exports.rd_abi()};
}
let loaded=null;
export function initializeRust(){
  if(!loaded)loaded=(async()=>{
    const r=await fetch(new URL('./vendor/rd-classic.wasm',import.meta.url));
    if(!r.ok)throw new Error('Модуль Rust не установлен. Требуется сборка с Rust.');
    const {backend,abi}=await instantiateRust(await r.arrayBuffer());
    if(abi!==3)throw new Error('Требуется актуальный модуль Rust ABI 3');
    return backend;
  })().catch(e=>{loaded=null;throw e;});
  return loaded;
}

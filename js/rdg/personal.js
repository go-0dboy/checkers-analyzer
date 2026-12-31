/** RDP1: personal collection. Binary legal-route tree and lossless UTF-8 tags.
 * Different magic/extension from RDG2 (which is a finished-game library). */
import {moves,san,posKey,fromKey,strictFEN,putVar,readVar,RULE} from './codec.js';
import {compress,decompress,join,MAX_RAW} from './format.js';
import {makeMove,stateToFEN,initialState} from '../rules.js';
const MAGIC='RDP1PACK',te=new TextEncoder(),td=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
export const RDP_EXTENSION='.rdp',RDP_MIME='application/octet-stream';
const RESULTS=new Set(['*','0-0','1-0','0-1','1/2-1/2','2-0','0-2','1-1']);
const MAX_NODES=100000,MAX_DEPTH=1200,MAX_TEXT=262144,MAX_GROUPS=10000,MAX_GAMES=100000;
const str=(a,v)=>{if(typeof v!=='string')throw Error('Некорректная строка RDP');const b=te.encode(v);if(b.length>MAX_TEXT||td.decode(b)!==v)throw Error('Недопустимая строка RDP');putVar(a,b.length);for(const x of b)a.push(x);};
const readStr=(a,p)=>{const n=readVar(a,p);if(n>MAX_TEXT||p.i+n>a.length)throw Error('Обрезанная строка RDP');const s=td.decode(a.subarray(p.i,p.i+n));p.i+=n;return s;};
function bounded(n,max){if(!Number.isInteger(n)||n<0||n>max)throw Error('Превышено ограничение RDP');return n;}
const tags=h=>Object.entries(h||{}).sort(([a],[b])=>a<b?-1:a>b?1:0);
function writeTags(a,h){const list=tags(h);bounded(list.length,1024);if(!RESULTS.has(h.Result))throw Error('Недопустимый результат');putVar(a,list.length);for(const [k,v] of list){if(!/^[A-Za-z]\w*$/.test(k))throw Error('Некорректный тег '+k);str(a,k);str(a,v);}}
function readTags(a,p){const n=bounded(readVar(a,p),1024),h=Object.create(null);let last='';for(let i=0;i<n;i++){const k=readStr(a,p);if(!/^[A-Za-z]\w*$/.test(k)||k<=last)throw Error('Неканонический тег RDP');last=k;h[k]=readStr(a,p);}if(!RESULTS.has(h.Result))throw Error('Недопустимый результат');if(h.GameType&&!/^25(?:,|$)/.test(h.GameType))throw Error('Иной тип шашек');return Object.fromEntries(Object.entries(h));}
function comments(a,values){if(!Array.isArray(values))throw Error('Некорректный комментарий');putVar(a,bounded(values.length,10000));for(const v of values)str(a,v);}
function readComments(a,p){return Array.from({length:bounded(readVar(a,p),10000)},()=>readStr(a,p));}
function sameMove(a,b){return san(a)===san(b)&&a.captures.join(',')===b.captures.join(',');}
function writeTree(a,list,state,context,depth=0){
 if(depth>MAX_DEPTH||!Array.isArray(list))throw Error('Слишком глубокое дерево RDP');const legal=moves(state),seen=new Set();putVar(a,bounded(list.length,legal.length));
 for(const n of list){if(++context.nodes>MAX_NODES)throw Error('Слишком большое дерево RDP');const rank=legal.findIndex(m=>sameMove(m,n.move));if(rank<0||seen.has(rank))throw Error('Недопустимый или повторный ход RDP');seen.add(rank);putVar(a,rank);str(a,n.annotation||'');comments(a,n.commentsBefore||[]);comments(a,n.commentsAfter||[]);writeTree(a,n.children,makeMove(state,legal[rank]),context,depth+1);}
}
function readTree(a,p,state,context,depth=0){
 if(depth>MAX_DEPTH)throw Error('Слишком глубокое дерево RDP');const legal=moves(state),count=bounded(readVar(a,p),legal.length),seen=new Set(),out=[];
 for(let i=0;i<count;i++){if(++context.nodes>MAX_NODES)throw Error('Слишком большое дерево RDP');const rank=readVar(a,p),move=legal[rank];if(!move||seen.has(rank))throw Error('Недопустимый или повторный ход RDP');seen.add(rank);const annotation=readStr(a,p),commentsBefore=readComments(a,p),commentsAfter=readComments(a,p),next=makeMove(state,move);out.push({move,before:state,state:next,annotation,commentsBefore,commentsAfter,children:readTree(a,p,next,context,depth+1)});}
 return out;
}
function writeGame(a,g){writeTags(a,g.headers);const key=posKey(g.rootState);fromKey(key);a.push(...key);putVar(a,bounded(g.rootState.plies||0,1000000));writeTree(a,g.tree,g.rootState,{nodes:0});}
function readGame(a,p){const headers=readTags(a,p);if(p.i+13>a.length)throw Error('Обрезанная начальная позиция');const rootState=fromKey(a.subarray(p.i,p.i+13));p.i+=13;rootState.plies=bounded(readVar(a,p),1000000);if(rootState.plies%2!==(rootState.turn==='b'?1:0))throw Error('Некорректная нумерация ходов');if(headers.FEN&&stateToFEN(strictFEN(headers.FEN))!==stateToFEN(rootState)||headers.SetUp==='1'&&!headers.FEN)throw Error('FEN не соответствует позиции RDP');const tree=readTree(a,p,rootState,{nodes:0});return {headers,rootState,tree,result:headers.Result};}
export function snapshotGame(headers,history){
 const h={...headers};if(!RESULTS.has(h.Result))h.Result='*';const start=history.root.state,fen=stateToFEN(start);
 if(fen!==stateToFEN(initialState())){h.SetUp='1';h.FEN=fen;}else{delete h.SetUp;delete h.FEN;}
 const a=[];writeGame(a,{headers:h,rootState:start,tree:history.root.children});const p={i:0};return readGame(Uint8Array.from(a),p);
}
export function emptyPersonal(name='Моя база данных'){return {name,bases:[{id:1,name:'Мои партии',games:[]}]};}
function id(n,seen){if(!Number.isInteger(n)||n<1||n>0xffffffff||seen.has(n))throw Error('Некорректный ID RDP');seen.add(n);return n;}
export function encodePersonal(db){
 const a=[],ids=new Set();str(a,RULE);str(a,db.name);if(!Array.isArray(db.bases)||!db.bases.length)throw Error('Нет базы RDP');putVar(a,bounded(db.bases.length,MAX_GROUPS));let count=0;
 for(const b of db.bases){putVar(a,id(b.id,ids));str(a,b.name);const seen=new Set();putVar(a,bounded(b.games.length,MAX_GAMES));for(const g of b.games){if(++count>MAX_GAMES)throw Error('Слишком много партий');putVar(a,id(g.id,seen));writeGame(a,g);if(a.length>MAX_RAW)throw Error('Личная база превышает 16 МиБ распакованных данных');}}
 const block=compress(Uint8Array.from(a)),head=new Uint8Array(20),v=new DataView(head.buffer);head.set(te.encode(MAGIC));v.setUint32(8,block.raw,true);v.setUint32(12,block.crc,true);v.setUint32(16,block.packedCrc,true);return join([head,block.data]);
}
export function decodePersonal(bytes){
 const a=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);if(a.length<21||a.length>MAX_RAW+65556||td.decode(a.subarray(0,8))!==MAGIC)throw Error('Требуется файл личной базы RDP (.rdp)');
 const v=new DataView(a.buffer,a.byteOffset,a.byteLength),data=a.subarray(20),raw=decompress({raw:v.getUint32(8,true),crc:v.getUint32(12,true),packedCrc:v.getUint32(16,true),bytes:data.length,data}),p={i:0};
 if(readStr(raw,p)!==RULE)throw Error('Неизвестная версия правил RDP');const name=readStr(raw,p),n=bounded(readVar(raw,p),MAX_GROUPS),bases=[],ids=new Set();if(!n)throw Error('Нет базы RDP');let count=0;
 for(let i=0;i<n;i++){const bid=id(readVar(raw,p),ids),bn=readStr(raw,p),m=bounded(readVar(raw,p),MAX_GAMES),games=[],seen=new Set();for(let j=0;j<m;j++){if(++count>MAX_GAMES)throw Error('Слишком много партий');const gid=id(readVar(raw,p),seen);games.push({id:gid,...readGame(raw,p)});}bases.push({id:bid,name:bn,games});}
 if(p.i!==raw.length)throw Error('Лишние данные RDP');return {name,bases};
}

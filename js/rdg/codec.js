/** RDG v2: exact routes, deterministic JS 0.4.2 rev2 rules. No evaluation/search. */
import {metadataFromHeaders,META_FIELDS} from './metadata.js';
import {initialState,createState,pdnSquareToIdx,nameToIdx,isDarkSquare,squareName,getLegalMoves,makeMove,stateToFEN} from '../rules.js';
export const RULE='ru64-js042-rev2-full-route-ascii-v2', RESULT=['1-0','1/2-1/2','0-1'];
const pieces=[null,'w','W','b','B'], sq=Array.from({length:32},(_,i)=>pdnSquareToIdx(i+1)), standard=stateToFEN(initialState());
export const MAX_PLIES=10000, MAX_RECORD=65536;
export const san=m=>m.path.map(squareName).join(m.isCapture?':':'-');
export function moves(s){return getLegalMoves(s).sort((a,b)=>{const x=san(a),y=san(b);return x<y?-1:x>y?1:0;});}
export function resultCode(r){let s=String(r||'').trim();return ['1-0','2-0'].includes(s)?0:['1-1','1/2-1/2'].includes(s)?1:['0-1','0-2'].includes(s)?2:-1;}
export function strictFEN(fen){
 const m=/^([wb]):([wb])([^:]*):([wb])([^:]*?)\.?$/i.exec(String(fen).trim());
 if(!m||m[2].toLowerCase()===m[4].toLowerCase())throw Error('Некорректный FEN: нужна сторона и обе секции W/B');
 const board=Array(64).fill(null);
 for(const [color,body] of [[m[2].toLowerCase(),m[3]],[m[4].toLowerCase(),m[5]]]){
  let count=0;
  for(let part of body.split(',').filter(x=>x.trim())){
   part=part.trim();const king=/^K/i.test(part);if(king)part=part.slice(1);
   const numeric=/^(\d{1,2})(?:-(\d{1,2}))?$/.exec(part);let ids=[];
   if(numeric){let a=Number(numeric[1]),b=Number(numeric[2]||a);if(a<1||b>32||b<a)throw Error('Поле за пределами 1–32');for(let n=a;n<=b;n++)ids.push(pdnSquareToIdx(n));}
   else if(/^[a-h][1-8]$/i.test(part))ids=[nameToIdx(part)];else throw Error('Непонятное поле FEN: '+part);
   for(const at of ids){if(!isDarkSquare(at)||board[at])throw Error('Повтор или светлое поле в FEN');if(!king&&((color==='w'&&at>=56)||(color==='b'&&at<8)))throw Error('Простая шашка на последней горизонтали');board[at]=king?color.toUpperCase():color;count++;}
  }
  if(count>12)throw Error('Больше 12 шашек одного цвета');
 }
 return createState(board,m[1].toLowerCase());
}
export function posKey(s){const out=new Uint8Array(13);if(s.turn==='b')out[0]=1;for(let i=0;i<32;i++){let d=pieces.indexOf(s.board[sq[i]]);if(d<0)throw Error('Неверная фигура');let p=1+i*3;out[p>>3]|=d<<(p&7);if((p&7)>5)out[(p>>3)+1]|=d>>(8-(p&7));}return out;}
export function fromKey(key){
 if(key.length!==13||(key[12]&254))throw Error('Неверный ключ позиции');
 let b=Array(64).fill(null);for(let i=0;i<32;i++){const p=1+i*3,d=((key[p>>3]|((key[(p>>3)+1]||0)<<8))>>(p&7))&7;if(d>=5)throw Error('Неверная фигура в ключе');b[sq[i]]=pieces[d];}
 return strictFEN(stateToFEN(createState(b,key[0]&1?'b':'w')));
}
export const hex=a=>Array.from(a,b=>b.toString(16).padStart(2,'0')).join('');
export const compare=(a,b)=>{for(let i=0;i<13;i++){const d=a[i]-b[i];if(d)return d;}return 0;};
export function putVar(out,n){if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw Error('Число вне диапазона');while(n>=128){out.push((n%128)|128);n=Math.floor(n/128);}out.push(n);}
export function readVar(a,p){let n=0,m=1;for(let j=0;j<5;j++){if(p.i>=a.length)throw Error('Неожиданный конец записи');let b=a[p.i++];n+=(b&127)*m;if(!(b&128)){if(n>0xffffffff||j&&b===0)throw Error('Неканонический varint');return n;}m*=128;}throw Error('Слишком длинный varint');}
class Bits{constructor(){this.a=[];this.v=0;this.n=0;}add(x,k){for(let i=k-1;i>=0;i--){this.v=(this.v<<1)|((x>>>i)&1);if(++this.n===8){this.a.push(this.v);this.n=0;this.v=0;}}}finish(){if(this.n)this.a.push(this.v<<(8-this.n));return this.a;}}
class Read{constructor(a,p){this.a=a;this.p=p*8;}take(n){let x=0;for(let i=0;i<n;i++,this.p++){if(this.p>=this.a.length*8)throw Error('Неполная запись хода');x=(x<<1)|((this.a[this.p>>3]>>(7-(this.p&7)))&1);}return x;}end(){const left=this.a.length*8-this.p;if(left>=8||this.take(left)!==0)throw Error('Лишние данные в записи');}}
function putRank(b,x,n){const k=Math.floor(Math.log2(n)),u=2**(k+1)-n;if(x<u)b.add(x,k);else b.add(x+u,k+1);}
function getRank(r,n){const k=Math.floor(Math.log2(n)),u=2**(k+1)-n,x=r.take(k);return x<u?x:((x<<1)|r.take(1))-u;}
export function recordHeader(a){if(a.length<2||a.length>MAX_RECORD||(a[0]&248)||(a[0]&3)===3)throw Error('Неверный заголовок партии');let p={i:1},n=readVar(a,p);if(!n||n>MAX_PLIES)throw Error('Недопустимое число полуходов');let s=initialState();if(a[0]&4){if(p.i+13>a.length)throw Error('Неполная начальная позиция');s=fromKey(a.subarray(p.i,p.i+13));p.i+=13;if(stateToFEN(s)===standard)throw Error('Неканоническая начальная позиция');}return {start:s,result:a[0]&3,n,offset:p.i};}
function recordFromBits(start,n,result,b){if(result<0||result>2||!Number.isInteger(result)||!n||n>MAX_PLIES)throw Error('Нужна законченная партия с допустимым числом ходов');const custom=stateToFEN(start)!==standard,out=[result|(custom?4:0)];putVar(out,n);if(custom)out.push(...posKey(start));out.push(...b.finish());if(out.length>MAX_RECORD)throw Error('Слишком большая запись');return Uint8Array.from(out);}
export function encodeGame(start,route,result){
 const b=new Bits();let s=start;
 for(const a of route){const ms=moves(s),j=ms.findIndex(m=>san(m)===a);if(j<0)throw Error('Недопустимый ход '+a);putRank(b,j,ms.length);s=makeMove(s,ms[j]);}
 return recordFromBits(start,route.length,result,b);
}
// Callback before each move and at final position; does not retain the whole game.
export function walk(a,visit){
 const h=recordHeader(a),r=new Read(a,h.offset);let s=h.start;
 for(let i=0;i<h.n;i++){const ms=moves(s);if(!ms.length)throw Error('Ходы после окончания партии');const j=getRank(r,ms.length),m=ms[j];if(!m)throw Error('Неверный ранг хода');visit?.(s,i,j,m,h.result);s=makeMove(s,m);}
 r.end();visit?.(s,h.n,-1,null,h.result);return h;
}
export function decodeGame(a){const route=[],states=[];const h=walk(a,(s,i,j,m)=>{states.push(stateToFEN(s));if(m)route.push(san(m));});return {result:h.result,start:states[0],route,states};}
// Exact identity without hash collisions. Ignore outcome separately to flag conflicting records.
export function identity(a){let s=String.fromCharCode(a[0]&~3);for(let i=1;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return s;}
export function parseGame(headers,text,ending){
 if(headers.GameType&&!/^25(?:,|$)/.test(headers.GameType.trim()))throw Error('Иной тип шашек');
 let hr=headers.Result?resultCode(headers.Result):-1,er=ending?resultCode(ending):-1;
 if(ending&&er<0||headers.Result&&hr<0||hr>=0&&er>=0&&hr!==er)throw Error('Неизвестный или противоречивый результат');
 const result=er>=0?er:hr;if(result<0)throw Error('Нет результата партии');
 if(headers.SetUp==='1'&&!headers.FEN)throw Error('Нет FEN для расстановки');
 const start=headers.FEN?strictFEN(headers.FEN):initialState();let s=start,n=0,b=new Bits(),expanded=0,last=0;
 text=text.replace(/[–—−]/g,'-').replace(/…/g,'...');
 const re=/\d+\.+|\$\d+|[!?]+|(?:[a-h][1-8]|\d{1,2})(?:[-:x×](?:[a-h][1-8]|\d{1,2}))+/gi;
 for(const m of text.matchAll(re)){
  if(text.slice(last,m.index).trim())throw Error('Неизвестная запись: '+text.slice(last,m.index).trim().slice(0,40));last=m.index+m[0].length;
  const token=m[0];if(/^\d+\.+$|^\$\d+$|^[!?]+$/.test(token))continue;
  const take=/[:x×]/i.test(token);if(take&&token.includes('-'))throw Error('Смешанный разделитель');
  const p=token.toLowerCase().split(/[-:x×]/i).map(v=>/^\d+$/.test(v)?pdnSquareToIdx(+v):nameToIdx(v));
  if(p.some(v=>v<0)||p.some(v=>!isDarkSquare(v)))throw Error('Неизвестное поле '+token);
  const all=moves(s),ms=all.filter(m=>m.isCapture===take&&m.from===p[0]&&m.to===p.at(-1));
  let exact=ms.filter(m=>m.path.length===p.length&&p.every((v,i)=>v===m.path[i]));
  if(!exact.length&&take)exact=ms.filter(m=>{let j=0;for(const x of m.path)if(x===p[j])j++;return j===p.length;});
  if(exact.length!==1)throw Error(exact.length?'Неоднозначный маршрут '+token:'Недопустимый ход '+token);
  const m0=exact[0];if(m0.path.length!==p.length)expanded++;putRank(b,all.indexOf(m0),all.length);if(++n>MAX_PLIES)throw Error('Слишком длинная партия');s=makeMove(s,m0);
 }
 if(text.slice(last).trim())throw Error('Неизвестная запись в конце партии');
 return {record:recordFromBits(start,n,result,b),expanded,metadata:metadataFromHeaders(headers)};
}
export function toPDN(a,metadata=null){const g=decodeGame(a),root=strictFEN(g.start),result=RESULT[g.result];let lines=['[GameType "25"]','[Result "'+result+'"]'];if(metadata){for(let i=0;i<META_FIELDS.length;i++)if(metadata[i]!==null&&metadata[i]!==undefined)lines.push('['+META_FIELDS[i]+' "'+metadata[i].replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"]');}if(g.start!==standard)lines.push('[SetUp "1"]','[FEN "'+g.start+'"]');let text=g.route.map((m,i)=>{const ply=i+(root.turn==='b'?1:0);return (ply%2===0?Math.floor(ply/2)+1+'. ':i===0?'1... ':'')+m;}).join(' ');return lines.join('\n')+'\n\n'+text+' '+result+'\n\n';}

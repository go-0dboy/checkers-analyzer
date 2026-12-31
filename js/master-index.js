import {canonicalGameIdentity} from './rdg/identity.js';
import {parsePDN} from './pdn.js';
import {stateToFEN,moveToString} from './rules.js';
import {PDNGameSplitter,detectPDNEncoding,blobChunks} from './pdn-stream.js';
export function resultFor(side,result){
 const w=['1-0','2-0'].includes(result),b=['0-1','0-2'].includes(result);
 if(['1/2-1/2','1-1'].includes(result))return 'd';
 if(!w&&!b)return 'unknown';
 return (side==='w'?w:b)?'w':'l';
}
export function normalizedMove(m){return String(m).toLowerCase().replace(/[x×]/g,':');}
export async function digest(text){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,'0')).join('');}
export async function gameIdentity(g){try{const id=await canonicalGameIdentity(g);if(id)return id;}catch{}return digest(JSON.stringify([g.white??null,g.black??null,g.event??null,g.site??null,g.date??null,g.round??null,g.result||'*',g.fen,...g.moves.map(normalizedMove)]));}
export async function makeMasterRecord(text){
 const p=parsePDN(text,{strict:true});
 if(p.headers.XRecovered)throw Error('Восстановленная запись не включается в статистику');
 if(p.headers.GameType&&!['25','25,0,8,8,N1,0'].includes(p.headers.GameType)&&!/^25(?:,|$)/.test(p.headers.GameType))throw Error('Не русские шашки');
 if(p.skipped?.length||!p.tree.length)throw Error('Некорректная партия');
 const rows=[],seen=new Set();let n=p.tree[0],ply=0;
 const moves=[];while(n){const fen=stateToFEN(n.before),move=normalizedMove(moveToString(n.move)),key=fen+'|'+move;moves.push(move);if(!seen.has(key)){seen.add(key);rows.push({fen,move,ply,result:p.result||'*'});}ply++;n=n.children[0];}
 const h=p.headers;
 const id=await gameIdentity({white:h.White,black:h.Black,date:h.Date,event:h.Event,site:h.Site,round:h.Round,result:p.result,fen:rows[0].fen,moves});
 return {game:{id,white:h.White||'?',black:h.Black||'?',date:h.Date||'?',event:h.Event||'?',round:h.Round||'?',result:p.result||'*',pdn:text,plies:ply},rows:rows.map(r=>({...r,gameId:id}))};
}
// Stream by actual PDN tag/movetext boundaries; at most one game plus one
// input chunk remains in working memory. Ignore tag-like lines inside comments.
export async function* streamPDNGames(file,onBytes,encoding='auto'){
 encoding=await detectPDNEncoding(file,encoding);
 const decoder=new TextDecoder(encoding,{fatal:true}),splitter=new PDNGameSplitter();
 let tail='',bytes=0;
 function* lines(final=false){
   let at;
   while((at=tail.search(/[\r\n]/))>=0){
     if(!final&&at===tail.length-1&&tail[at]==='\r')break;
     const l=tail.slice(0,at),skip=tail[at]==='\r'&&tail[at+1]==='\n'?2:1;
     tail=tail.slice(at+skip);yield* splitter.line(l);
   }
   if(tail.length>4*1024*1024)throw Error('Слишком длинная строка PDN');
 }
 for await(const value of blobChunks(file)){
   bytes+=value.byteLength;tail+=decoder.decode(value,{stream:true});
   yield* lines();onBytes?.(bytes,file.size);
 }
 tail+=decoder.decode();yield* lines(true);
 if(tail)yield* splitter.line(tail);
 const g=splitter.flush();if(g)yield g;
}

/** R34: official mandatory-continuation rules revision 2, verified upstream 1–4-piece tables. */
import rd from './vendor/rd-engine.js';
const SMALL_HASH='b4c04e8ad1035283b5725ab9a3a4fbea0d3bfbedf875f65b41d7f9768c679c40';
const COMPACT4_HASH='58555bffd424236383d7dfebbb7f643f3ae06e61bdd47f11594c7d181367e924';
const DENSE4_HASH='dcd0f1a5c32bffffe66e1a4d8a1244645e9348b1453addd52a53c5ed898315f5';
export const TB_ID='ru64-r2:'+SMALL_HASH+':'+DENSE4_HASH;
const offsets=[0,0,256,16128];
const C=Array.from({length:33},()=>new Uint32Array(5));
for(let n=0;n<=32;n++){C[n][0]=1;for(let k=1;k<=Math.min(n,4);k++)C[n][k]=(n?C[n-1][k-1]+C[n-1][k]:0);}
function slot(p,n){
  let occ=p.allPieces()>>>0, rank=0,prev=-1,assignment=0,i=0;
  while(occ){const sq=rd.lsb(occ),mask=(1<<sq)>>>0;occ=(occ&(occ-1))>>>0;
    for(let c=prev+1;c<sq;c++)rank+=C[31-c][n-i-1];
    const type=p.b[1]&mask?1:p.b[2]&mask?2:p.b[3]&mask?3:0;
    assignment+=type*4**i++;prev=sq;
  }
  return (rank*4**n+assignment)*2+p.sideToMove;
}
async function sha(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}
let small=null,dense4=null,compact4=null,loading=null,revision=0;
export const tablebaseRevision=()=>revision;
export async function installSmall(bytes){
  if(bytes.byteLength!==651008||await sha(bytes)!==SMALL_HASH)throw new Error('Неверная контрольная сумма базы 1–3 фигур');
  small=new Uint8Array(bytes);revision++;
}
async function fetchVerifiedBytes(path,rawLength){
  const r=await fetch(new URL(path,import.meta.url));
  if(!r.ok)throw new Error('Не удалось загрузить встроенную базу');
  let bytes=await r.arrayBuffer();
  if(bytes.byteLength!==rawLength){
    // Web distribution is gzip; Android uses raw assets (APK compression).
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  if(bytes.byteLength!==rawLength)throw new Error('Неверный размер встроенной базы');
  return bytes;
}
export function initializeTablebase(){
  if(!loading)loading=(async()=>{
    await installSmall(await fetchVerifiedBytes('../data/rd-tb-123.gz',651008));
    if(globalThis.location?.hostname==='appassets.androidplatform.net'){
      await installCompact4(await fetchVerifiedBytes('../data/rd-tb-4.pack',18411520));
    }else await installDense4(await fetchVerifiedBytes('../data/rd-tb-4.gz',55234624));
    return true;
  })().catch(e=>{loading=null;throw e;});
  return loading;
}
export async function verifyDense4(blob){
  if((blob.byteLength??blob.size)!==55234624)throw new Error('Нужна проверенная четырёхфигурная база R34');
  const bytes=blob instanceof ArrayBuffer?blob:await blob.arrayBuffer();
  if(await sha(bytes)!==DENSE4_HASH)throw new Error('Контрольная сумма четырёхфигурной базы не совпадает');
  const h=new DataView(bytes);
  if(new TextDecoder().decode(new Uint8Array(bytes,0,8))!=='JSTBD201'||h.getUint32(12,true)!==4||h.getUint32(40,true)!==1||h.getUint32(44,true)!==2)throw new Error('Неподдерживаемая база');
  return h;
}
export async function installDense4(blob){const next=await verifyDense4(blob);dense4=next;compact4=null;revision++;}
export async function installCompact4(bytes){
 if(bytes.byteLength!==18411520||await sha(bytes)!==COMPACT4_HASH)throw new Error('Неверная контрольная сумма компактной базы 4 фигур');
 compact4=new Uint8Array(bytes);dense4=null;revision++;
}
export function decodeCompact4(code){
 if(code===undefined||code===0)return null;
 if(code===1)return {wdl:0,dtm:0};
 if(code<128)return {wdl:-1,dtm:code-2};
 return {wdl:1,dtm:code-128};
}
export const verifiedTablebase={
  maxPieces:4,
  probeRaw(position){
    const n=rd.popcount(position.allPieces());if(!n||n>4)return null;
    const ix=slot(position,n);let wdl,dtm;
    if(n<=3){if(!small)return null;const v=small[offsets[n]+ix];if(v===255||v===undefined)return null;wdl=(v>>>6)-1;dtm=v&63;}
    else if(compact4){const record=decodeCompact4(compact4[ix]);if(!record)return null;({wdl,dtm}=record);}
    else {if(!dense4)return null;const off=64+ix*3,code=dense4.getUint8(off);if(code<2||code>4)return null;wdl=code-3;dtm=dense4.getUint16(off+1,true);}
    return {wdl,dtm};
  },
  probeScore(position,ply=0){
    const raw=verifiedTablebase.probeRaw(position);if(!raw)return null;const {wdl,dtm}=raw;
    if(wdl===0)return {score:0,wdl,dtm};
    if(wdl===-1&&dtm===0)return {score:-100000+ply,wdl,dtm};
    if(dtm>30-position.reversiblePly)return null;
    // A DTM certificate is for a history-free board. If a position has
    // already occurred twice in the reversible ancestry, a route that
    // revisits it may draw earlier than DTM. Search with the real history.
    if(position.reversiblePly>=4&&position._historyPly){
      const seen=new Set(),n=position._historyPly;
      for(let i=Math.max(0,n-position.reversiblePly);i<n;i++){
        const k=position._histKey[i]+':'+position._histKeyHi[i];
        if(seen.has(k))return null;seen.add(k);
      }
    }
    return {score:wdl*(99000-dtm),wdl,dtm};
  }
};

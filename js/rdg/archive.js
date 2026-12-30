/** Metadata-only catalogue, shared by worker requests. No position index, no move decoding. */
import {RESULT} from './codec.js';
export const normalizeArchiveText=v=>String(v??'').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').trim().replace(/\s+/g,' ');
const known=v=>v!=null&&String(v).trim()!==''&&String(v).trim()!=='?';
const yearOf=v=>{const s=/^(\d{4})(?:[-.]|$)/.exec(String(v??'').trim());return s&&Number(s[1])>0?Number(s[1]):null;};
const collator=new Intl.Collator('ru',{sensitivity:'base',numeric:true});
const sortedBy=Object.freeze(['year-desc','year-asc','name-asc','name-desc']);
const resultModes=Object.freeze(['all','white','black','draw','win','loss']);
export function archiveFilters(f={}){
 const year=v=>/^\d{4}$/.test(String(v??'').trim())&&Number(v)>0?Number(v):null;
 const player=normalizeArchiveText(f.player);
 return {q:normalizeArchiveText(f.q),player,playerExact:!!f.playerExact,opponent:normalizeArchiveText(f.opponent),opponentExact:!!f.opponentExact,event:normalizeArchiveText(f.event),from:year(f.from),to:year(f.to),result:resultModes.includes(f.result)&&(!['win','loss'].includes(f.result)||player)?f.result:'all',sort:sortedBy.includes(f.sort)?f.sort:'year-desc'};
}
export class ArchiveCatalog{
 constructor(c,overlay=[]){
  this.baseCount=c.metadata.length;this.overlayIds=overlay.map(g=>g.id);this.token=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);this.snapshot=null;
  this.rows=[];this.players=new Map();this.events=new Map();this.orders=new Map();this.last=null;
  const intern=new Map(),norm=v=>{if(!known(v))return '';if(!intern.has(v))intern.set(v,normalizeArchiveText(v));return intern.get(v);};
  const add=(id,m,r)=>{
   const [white,black,event,site,date,round]=m, w=norm(white),b=norm(black),e=norm(event);
   this.rows.push({id,white,black,event,site,date,round,year:yearOf(date),result:RESULT[r],r,w,b,e});
   for(const [n,d] of [[w,white],[b,black]])if(n&&!this.players.has(n))this.players.set(n,d);
   if(e&&!this.events.has(e))this.events.set(e,event);
  };
  for(let i=0;i<c.metadata.length;i++)add('b:'+i,c.metadata[i],c.routes[c.routeIds[i]][0]&3);
  for(const g of overlay)add('i:'+g.id,g.metadata,g.record[0]&3);
 }
 order(sort){
  if(this.orders.has(sort))return this.orders.get(sort);
  const dir=sort.endsWith('desc')?-1:1,byName=sort.startsWith('name');
  const names=(a,b)=>{
   const cmp=(x,y)=>x&&y?dir*collator.compare(x,y):x?-1:y?1:0;
   return cmp(a.w,b.w)||cmp(a.b,b.b);
  };
  const years=(a,b)=>a.year===null?(b.year===null?0:1):b.year===null?-1:dir*(a.year-b.year);
  const order=Array.from({length:this.rows.length},(_,i)=>i);
  order.sort((i,j)=>(byName?names(this.rows[i],this.rows[j]):years(this.rows[i],this.rows[j]))||i-j);
  this.orders.set(sort,order);return order;
 }
 matching(filters){
  const f=archiveFilters(filters),key=JSON.stringify(f);
  if(this.last?.key!==key){
   const match=(v,q,exact=false)=>!q||(exact?v===q:v.includes(q));
   const terms=f.q.split(" ").filter(Boolean);
   const arr=this.order(f.sort).filter(i=>{
    const x=this.rows[i];
    if(terms.length&&!terms.every(q=>x.w.includes(q)||x.b.includes(q)||x.e.includes(q)))return false;
    if(f.event&&!x.e.includes(f.event)||f.from!==null&&(x.year===null||x.year<f.from)||f.to!==null&&(x.year===null||x.year>f.to))return false;
    let white=match(x.w,f.player,f.playerExact)&&match(x.b,f.opponent,f.opponentExact),black=match(x.b,f.player,f.playerExact)&&match(x.w,f.opponent,f.opponentExact);
    if(!white&&!black)return false;
    if(f.result==='white')return x.r===0;
    if(f.result==='black')return x.r===2;
    if(f.result==='draw')return x.r===1;
    // With ambiguous partial names on both sides, do not mislabel a result.
    if(f.result==='win'||f.result==='loss')return x.r!==1&&white!==black&&(f.result==='win'?(white?x.r===0:x.r===2):(white?x.r===2:x.r===0));
    return true;
   });
   this.last={key,arr};
  }
  return this.last.arr;
 }
 query(filters,offset=0,limit=80){
  const arr=this.matching(filters);offset=Math.max(0,Math.min(arr.length,Math.trunc(Number(offset)||0)));limit=Math.max(1,Math.min(120,Math.trunc(Number(limit)||80)));
  return {total:arr.length,offset,games:arr.slice(offset,offset+limit).map(i=>{const {id,white,black,event,site,date,round,year,result}=this.rows[i];return {id,white,black,event,site,date,round,year,result};})};
 }
 view(filters,token){
  const indices=Uint32Array.from(this.matching(filters));
  if(!this.snapshot){
   const strings=[null],dict=new Map([[null,0]]),intern=v=>{v=v??null;if(!dict.has(v)){dict.set(v,strings.length);strings.push(v);}return dict.get(v);};
   const table=new Uint32Array(this.rows.length*6);
   for(let i=0;i<this.rows.length;i++){
    const g=this.rows[i],p=i*6;table[p]=intern(g.white);table[p+1]=intern(g.black);table[p+2]=intern(g.event);table[p+3]=intern(g.date);table[p+4]=g.year||0;table[p+5]=g.r;
   }
   this.snapshot={strings,table,baseCount:this.baseCount,overlayIds:this.overlayIds};
  }
  return {token:this.token,indices,...(token===this.token?{}:{catalog:this.snapshot})};
 }
 suggest(q,kind='all'){
  q=normalizeArchiveText(q);if(!q)return [];
  const out=[];
  for(const [map,type] of [[this.players,'player'],[this.events,'event']]){
   if(kind!=='all'&&kind!==type)continue;
   for(const [key,label] of map)if(key.includes(q))out.push({label,kind:type,prefix:key.startsWith(q)});
  }
  return out.sort((a,b)=>Number(b.prefix)-Number(a.prefix)||collator.compare(a.label,b.label)).slice(0,6).map(({label,kind})=>({label,kind}));
 }
}

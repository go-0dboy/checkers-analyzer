// Metadata schema, independent of the move codec. null = tag absent;
// explicit "" or "?" are retained, as are spelling and date precision.
export const META_FIELDS=Object.freeze(['White','Black','Event','Site','Date','Round']);
export const META_BLOCK=1024;
export function metadataFromHeaders(h={}){return META_FIELDS.map(k=>Object.prototype.hasOwnProperty.call(h,k)?String(h[k]):null);}
export function normalizeMetadata(meta=null){
 if(meta===null||meta===undefined)return META_FIELDS.map(()=>null);
 if(!Array.isArray(meta)||meta.length!==META_FIELDS.length||meta.some(x=>x!==null&&(typeof x!=='string'||x.length>65536)))throw Error('Некорректные метаданные партии');
 return meta.slice();
}
export function metadataKey(meta){return JSON.stringify(meta);}
export function matchesMetadata(meta,filters={}){
 const norm=s=>String(s??'').normalize('NFC').toLowerCase().trim();
 const match=(v,q)=>!q||norm(v).includes(q);
 const player=norm(filters.player);
 return (!player||match(meta[0],player)||match(meta[1],player))&&match(meta[2],norm(filters.event))&&match(meta[3],norm(filters.site))&&match(meta[4],norm(filters.date));
}

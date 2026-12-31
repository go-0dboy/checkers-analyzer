import {encodeGame,strictFEN,resultCode} from './codec.js';
import {normalizeMetadata} from './metadata.js';
export function recordIdentityBytes(record,metadata){
 const tail=new TextEncoder().encode(JSON.stringify(normalizeMetadata(metadata))),bytes=new Uint8Array(4+record.length+tail.length);
 new DataView(bytes.buffer).setUint32(0,record.length,true);bytes.set(record,4);bytes.set(tail,4+record.length);return bytes;
}
export const asHex=b=>Array.from(b,c=>c.toString(16).padStart(2,'0')).join('');
export async function recordIdentity(record,metadata){return asHex(new Uint8Array(await crypto.subtle.digest('SHA-256',recordIdentityBytes(record,metadata))));}
export function metadataOf({white,black,event,site,date,round}){return [white,black,event,site,date,round].map(v=>v===undefined||v===null?null:String(v));}
export async function canonicalGameIdentity(g){
 const result=resultCode(g.result);if(result<0)return null;
 return recordIdentity(encodeGame(strictFEN(g.fen),g.moves.map(m=>String(m).toLowerCase().replace(/[x×]/g,':')),result),metadataOf(g));
}

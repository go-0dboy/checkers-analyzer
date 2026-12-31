// Derive a small synchronous adjudication oracle from the verified 4-piece
// tablebase. Its only purpose is the 6.1.8.5 exception; not a second engine.
import fs from 'node:fs';
import zlib from 'node:zlib';
import {createHash} from 'node:crypto';
import rd from '../js/vendor/rd-engine.js';
import {installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
const raw=zlib.gunzipSync(fs.readFileSync('data/rd-tb-4.gz'));
await installDense4(new Blob([raw]));
const road=[],off=[];
for(let i=0;i<64;i++)if((i%8+Math.floor(i/8))%2===0)(i%8===Math.floor(i/8)?road:off).push(i);
const idx=Object.fromEntries(rd.SQUARE_NAMES.map((n,i)=>[n,i]));
const toSq=i=>idx['abcdefgh'[i%8]+(Math.floor(i/8)+1)];
const bytes=new Uint8Array(2024*8*8*2/8);
let rank=0,valid=0,draws=0;
const p=new rd.Position(),q=new rd.Position();
for(let a=0;a<24;a++)for(let b=a+1;b<24;b++)for(let c=b+1;c<24;c++,rank++)for(let types=0;types<8;types++)for(let r=0;r<8;r++)for(let side=0;side<2;side++){
 const positions=[off[a],off[b],off[c]],pieceTypes=positions.map((_,i)=>types&(1<<i)?2:1);
 if(positions.some((sq,i)=>sq>=56&&pieceTypes[i]===1))continue;
 p.clear();q.clear();
 for(let i=0;i<3;i++){p.setPiece(toSq(positions[i]),pieceTypes[i]);q.setPiece(toSq(63-positions[i]),pieceTypes[i]+2);}
 p.setPiece(toSq(road[r]),4);q.setPiece(toSq(63-road[r]),2);
 p.setSideToMove(side);q.setSideToMove(side^1);
 const x=verifiedTablebase.probeRaw(p),y=verifiedTablebase.probeRaw(q);
 if(!x||!y||x.wdl!==y.wdl||x.dtm!==y.dtm)throw Error('Tablebase mirror asymmetry at '+rank);
 valid++;
 if(x.wdl===0){const bit=((rank*8+types)*8+r)*2+side;bytes[bit>>3]|=1<<(bit&7);draws++;}
}
const base64=Buffer.from(bytes).toString('base64');
fs.writeFileSync('js/road-draw-mask.js','// Generated from the R34 verified four-piece source, never hand edit.\n// SHA256 '+createHash('sha256').update(bytes).digest('hex')+'\nexport const ROAD_DRAW_MASK="'+base64+'";\n');
console.log({valid,draws,rank,bytes:bytes.length,hash:createHash('sha256').update(bytes).digest('hex')});

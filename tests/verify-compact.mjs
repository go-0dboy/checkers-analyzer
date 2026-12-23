// All slots, including DTM > 30, must be represented exactly on Android.
import fs from 'node:fs';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {decodeCompact4,installCompact4,installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
import rd from '../js/vendor/rd-engine.js';
const raw=zlib.gunzipSync(fs.readFileSync('data/rd-tb-4.gz'));
const packed=fs.readFileSync(process.argv[2]||'android/build/stage/web/data/rd-tb-4.pack');
assert.equal(packed.length,(raw.length-64)/3);
let valid=0;
for(let i=0,j=64;i<packed.length;i++,j+=3){
 const code=raw[j],dtm=raw.readUInt16LE(j+1),d=decodeCompact4(packed[i]);
 if(code===0){if(d!==null)throw Error('Invalid '+i);}
 else {if(!d||d.wdl!==code-3||d.dtm!==dtm)throw Error('Mismatch '+i);valid++;}
}
await installCompact4(packed);
const fens=['W:WKa1,Kc1:BKf8,Kh8','W:WKc3,e3:Bb4,h6','B:WKa1,Kc1:BKh6,Kf8'];
const results=fens.map(f=>verifiedTablebase.probeScore(rd.parsePosition(f)));
await installDense4(new Blob([raw]));
assert.deepEqual(fens.map(f=>verifiedTablebase.probeScore(rd.parsePosition(f))),results);
console.log('Compact source parity:',packed.length,'slots,',valid,'valid, exact WDL and DTM');

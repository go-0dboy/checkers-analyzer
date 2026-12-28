import fs from 'node:fs';
import readline from 'node:readline';
import {createRequire} from 'node:module';import path from 'node:path';import assert from 'node:assert/strict';
const root=process.cwd(),folder=path.resolve(process.argv[3]),require=createRequire(path.join(path.resolve(process.argv[2]),'package.json'));
import rd from '../../js/vendor/rd-engine.js';import model from '../../js/models/rdg-eval.js';
import {createState,toPosition} from '../../js/rules.js';
const baseline=rd.createDefaultEvaluator(),candidate=rd.createStrategicEvaluator(model),native=require('./evaluate-strategic.js').createStrategicEvaluator(model);
const report=JSON.parse(fs.readFileSync(path.join(folder,'js-report.json'))),scale=report.scale;
let n=0,total=0,lb=0,lc=0,bb=0,bc=0,da=0,db=0,dc=0,ma=0,mc=0;const stable=z=>Math.max(0,z)+Math.log1p(Math.exp(-Math.abs(z)));
for await (const l of readline.createInterface({input:fs.createReadStream(path.join(folder,'positions.tsv'))})){
 const [gid,rr,ww,bl,kk,side,ply,result,weight]=l.split('\t');if(rr!=='2')continue;const w=+ww,b=+bl,k=+kk,s=+side,y=+result/2,wt=+weight;const board=Array(64).fill(null);
 for(let i=0;i<32;i++){const bit=1<<i,r=i>>2,c=(i&3)*2+(r&1);if(w&bit)board[r*8+c]=k&bit?'W':'w';else if(b&bit)board[r*8+c]=k&bit?'B':'b';}
 const p=toPosition(createState(board,s?'b':'w'));const a=(s?-1:1)*baseline(p),c=(s?-1:1)*candidate(p);assert.equal(candidate(p),native(p));const za=a/scale,zc=c/scale,pa=1/(1+Math.exp(-za)),pc=1/(1+Math.exp(-zc));n++;total+=wt;lb+=wt*(stable(za)-y*za);lc+=wt*(stable(zc)-y*zc);bb+=wt*(pa-y)**2;bc+=wt*(pc-y)**2;ma+=wt*Math.abs(pa-y);mc+=wt*Math.abs(pc-y);if(y!==.5){da+=wt;db+=wt*((a>0)==(y>.5));dc+=wt*((c>0)==(y>.5));}
}
const out={positions:n,baseline:{loss:lb/total,brier:bb/total,mae:ma/total,decisive_accuracy:db/da},candidate:{loss:lc/total,brier:bc/total,mae:mc/total,decisive_accuracy:dc/da},native_bundle_parity:n};fs.writeFileSync(path.join(folder,'runtime-report.json'),JSON.stringify(out,null,2));console.log(out)

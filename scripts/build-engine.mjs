import { build } from 'esbuild';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const revision = '9d928d6daf8a9f754f1654fd269cff72eab1f042';
const source = resolve(process.argv[2] || '../russian_draughts_engine');
const git = (...args) => execFileSync('git', ['-C', source, ...args], {encoding:'utf8'});
if (git('rev-parse',revision).trim() !== revision) throw new Error('Upstream revision not available');
const model = git('show', revision+':models/eval-strategic-domain-v1.json');
if(createHash('sha256').update(model).digest('hex') !== '94e4d1e70cad23daa74dd709e5c3783a3a9a81245bee7a06dab93546e537e598') throw new Error('Wrong evaluator');
const work = await mkdtemp(join(tmpdir(),'rd-engine-'));
try {
  await import('node:fs/promises').then(async ({mkdir}) => {
    for(const dir of ['config','models']) await mkdir(join(work,dir));
  });
  for(const f of ['types.js','bitboard.js','movegen.js','position.js','evaluate.js','evaluate-psqt.js','evaluate-strategic.js','search.js','search-params.js','tt.js','notation.js','config/search-config.json','config/eval-params.json','models/eval-strategic-domain-v1.json','LICENSE'])
    await writeFile(join(work,f),git('show',revision+':'+f));
  // Expose the exact paths already traversed by upstream movegen. The search
  // still uses the original MoveList; only the UI supplies a different sink.
  const movegen=join(work,'movegen.js');
  await writeFile(movegen,(await readFile(movegen,'utf8'))+`
module.exports.generateAllRoutes=function(board,color){
  const routes=[];
  generateAllMoves(board,color,{
    count:0,
    reset(){this.count=0;routes.length=0;},
    pushMask(from,to,capture,promo,mask){
      this.count++;
      routes.push({from,to,capture,promo,mask,
        path:capture?Array.from(_tmpPath.subarray(0,_tmpPathLen)):[from,to],
        captures:capture?Array.from(_tmpCaptured.subarray(0,_tmpCapLen)):[]});
    }
  });
  return routes;
};
`);
  // Observational only: report real visited nodes at the engine's existing
  // 1024-node deadline checkpoints. No changes to search or evaluation.
  const searchPath=join(work,'search.js');
  const originalSearch=await readFile(searchPath,'utf8');
  const needle='        this.nodes++;';
  if(originalSearch.split(needle).length!==2)throw new Error('Unexpected upstream search checkpoint');
  await writeFile(searchPath,originalSearch.replace(needle,needle+'\n        if ((this.nodes & 1023) === 0 && this.progressHook) this.progressHook(this.nodes);'));
  await writeFile(join(work,'browser-entry.js'),`
const types=require('./types.js');
const moves=require('./movegen.js');
const {Position}=require('./position.js');
const {Searcher}=require('./search.js');
const {createStrategicEvaluator}=require('./evaluate-strategic.js');
const model=require('./models/eval-strategic-domain-v1.json');
const {parsePosition,formatPosition,move64ToString}=require('./notation.js');
const {popcount,lsb}=require('./bitboard.js');
module.exports={...types,...moves,Position,Searcher,parsePosition,formatPosition,move64ToString,popcount,lsb,createDefaultEvaluator:()=>createStrategicEvaluator(model)};
`);
  const license=await readFile(join(work,'LICENSE'),'utf8');
  await build({absWorkingDir:work,entryPoints:['browser-entry.js'],bundle:true,format:'esm',platform:'browser',target:'es2020',outfile:resolve('js/vendor/rd-engine.js'),legalComments:'none',minify:true,banner:{js:'/*! russian_draughts_engine v0.4.1, '+revision+'\n'+license+'\n*/'}});
  // R19: preserve the pinned v0.4.1 evaluator/search and correct one
  // move-generation rule in the pinned esbuild output. A king may choose
  // any free landing beyond a victim; further captures are obligatory only
  // if available from that chosen square (Russian rules 6.1.5.2/6).
  // Exact guard intentionally fails if the upstream bundle or compiler changes.
  const bundled=resolve('js/vendor/rd-engine.js');
  const before=await readFile(bundled,'utf8');
  const old='f=0,y=l;for(;y!==0;){let d=q(y);y&=y-1;let _=(t&~p[s]|p[d])>>>0;jr(d,_,u)&&(f|=p[d])}let m=f||l;';
  if(before.split(old).length!==2)throw new Error('Unexpected pinned capture-generator bundle');
  await writeFile(bundled,before.replace(old,'m=l;').replace('/*! russian_draughts_engine v0.4.1,','/*! russian_draughts_engine v0.4.1 + R19 capture-rule correction,'));

} finally { await rm(work,{recursive:true,force:true}); }


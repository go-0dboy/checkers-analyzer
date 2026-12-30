import { build } from 'esbuild';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const revision = '7e95cc5372d2c1930b51b36342923a9b33f26a62';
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
  const moveSource=await readFile(movegen,'utf8');
  // Keep the proven R19 capture semantics matching the rebuilt tablebases.
  const oldLanding=moveSource.slice(moveSource.indexOf('        // If at least one landing square'),moveSource.indexOf('        while (lb !== 0)'));
  if(!oldLanding.includes('let lb = continuingLand || land;'))throw new Error('Unexpected upstream capture code');
  await writeFile(movegen,moveSource.replace(oldLanding,'        let lb = land;\n')+`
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
  const drawBeforeTerminal = '        if (position.reversiblePly >= 8 && position.isRepetition(3)) return 0;\n        if (position.reversiblePly >= 30) return 0;';
  if(!originalSearch.includes(drawBeforeTerminal))throw new Error('Unexpected upstream adjudication');
  // At the draw boundary an immobilized side has already lost. Check only
  // there, not on every normal search node.
  const terminalFirst = `        if ((position.reversiblePly >= 8 && position.isRepetition(3)) || position.reversiblePly >= 30) {
            const terminalMoves = this.lists[ply];
            generateAllMoves(position, position.sideToMove, terminalMoves);
            return terminalMoves.count === 0 ? -VALUE_MATE + ply : 0;
        }`;
  await writeFile(searchPath,originalSearch.replace(drawBeforeTerminal,terminalFirst).replace(needle,needle+'\n        if ((this.nodes & 1023) === 0 && this.progressHook) this.progressHook(this.nodes);'));
  await writeFile(join(work,'browser-entry.js'),`
const types=require('./types.js');
const moves=require('./movegen.js');
const {Position}=require('./position.js');
const {Searcher}=require('./search.js');
const {createStrategicEvaluator}=require('./evaluate-strategic.js');
const model=require('./models/eval-strategic-domain-v1.json');
const {parsePosition,formatPosition,move64ToString}=require('./notation.js');
const {popcount,lsb}=require('./bitboard.js');
module.exports={...types,...moves,Position,Searcher,parsePosition,formatPosition,move64ToString,popcount,lsb,createStrategicEvaluator,createDefaultEvaluator:()=>createStrategicEvaluator(model)};
`);
  const license=await readFile(join(work,'LICENSE'),'utf8');
  await build({absWorkingDir:work,entryPoints:['browser-entry.js'],bundle:true,format:'esm',platform:'browser',target:'es2020',outfile:resolve('js/vendor/rd-engine.js'),legalComments:'none',minify:true,banner:{js:'/*! russian_draughts_engine v0.4.2 + ru64 rules rev3 + R33 adjudication, '+revision+'\n'+license+'\n*/'}});
} finally { await rm(work,{recursive:true,force:true}); }

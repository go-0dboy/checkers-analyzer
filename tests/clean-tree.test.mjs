import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
test('no former search/evaluation/trainer/tablebase or their controls in runtime',()=>{
 for(const p of ['js/engine.js','js/legacy-eval.js','js/train-worker.js','js/tb.js','js/tb-worker.js','data/checkers-weights.json','data/tb-2.bin','data/tb-3.bin','data/tb-4.bin'])assert(!fs.existsSync(p),p);
 assert(!/id="tb-(?:import|clear4|bundled4|small-status|status)"|data-pref="aiTablebase"/.test(fs.readFileSync('index.html','utf8')));
 const actual=JSON.parse(fs.readFileSync('data/manifest.json','utf8'));assert.deepEqual(Object.keys(actual),['openings']);assert(!fs.existsSync('data/games.json'));assert.equal(JSON.parse(fs.readFileSync('data/rdg-library/manifest.json','utf8')).version,3);
 const files=['index.html','sw.js',...fs.readdirSync('js').filter(p=>p.endsWith('.js')).map(p=>path.join('js',p))];
 for(const p of files){const s=fs.readFileSync(p,'utf8');assert(!/legacy-eval\.js|train-worker\.js|tb-worker\.js|checkers-weights\.json|tb-[234]\.bin|id="train-|id="tb-run"|id="tb-k"|from '\.\/engine\.js'/.test(s),p);}
});

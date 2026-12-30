import test from 'node:test';
import assert from 'node:assert/strict';
import {ArchiveCatalog,archiveFilters} from '../js/rdg/archive.js';
import {analysisPrefs} from '../js/analysis-options.js';
import {reviewOptions} from '../js/game-review.js';
import {analysisKey} from '../js/analysis-cache.js';
import {initialState} from '../js/rules.js';
const row=(w,b,event,date)=>[w,b,event,'?',date,'?'];
const c={routes:[Uint8Array.of(0,1),Uint8Array.of(1,1),Uint8Array.of(2,1)],routeIds:[0,2,1,2,0,0,1],metadata:[
 row('Семёнов И.','Иванов','Чемпионат 2020','2020.??.??'),
 row('Иванов','Семенов И.','Кубок','2022.01.01'),
 row('Семенов И.','Петров','Кубок','?'),
 row('Семенов И.','Иванов','Кубок','2019.01.01'),
 row('Зотов','Семенов И.','Кубок','2018.??.??'),
 row('Семенов П.','Семёнов И.','Кубок','2024.01.01'),
 row('?','Иванов',null,'0000.00.00'),
]};
const base=()=>new ArchiveCatalog(c,[{id:'added',record:Uint8Array.of(1,1),metadata:row('Семёнов И.','Иванов','Кубок','2023.01.01')}]);
const ids=(a,f)=>a.query(f,0,120).games.map(x=>x.id);
test('archive metadata includes imported records, unknown year at end in both orders, no move decode',()=>{
 const a=base();assert.equal(a.query({}).total,8);
 assert.deepEqual(ids(a,{sort:'year-desc'}),['b:5','i:added','b:1','b:0','b:3','b:4','b:2','b:6']);
 assert.deepEqual(ids(a,{sort:'year-asc'}),['b:4','b:3','b:0','b:1','i:added','b:5','b:2','b:6']);
 assert.equal(a.query({sort:'name-asc'}).games.at(-1).id,'b:6');
 assert.equal(a.query({sort:'name-desc'}).games.at(-1).id,'b:6');
 assert.equal(a.query({},1,2).games.length,2);
 assert.equal(a.query({},999,2).games.length,0);
});
test('all outcomes, selected player either colour, exact/partial names, head-to-head and dates',()=>{
 const a=base();
 assert.equal(a.query({result:'white'}).total,3);
 assert.equal(a.query({result:'draw'}).total,3);
 assert.equal(a.query({result:'black'}).total,2);
 assert.deepEqual(ids(a,{player:'Семенов И.',playerExact:true,result:'win'}),['b:1','b:0']);
 assert.deepEqual(ids(a,{player:'Семёнов И.',playerExact:true,result:'loss'}),['b:5','b:3','b:4']);
 assert.deepEqual(ids(a,{player:'Семёнов И.',playerExact:true,opponent:'Иванов',result:'draw'}),['i:added']);
 assert.deepEqual(ids(a,{q:'Семенов  Чемпионат'}),['b:0']);
 assert.deepEqual(ids(a,{event:'кубок',from:'2022',to:'2023'}),['i:added','b:1']);
 assert.equal(a.query({player:'семенов',result:'loss'}).games.some(g=>g.id==='b:5'),false);
 assert.equal(a.query({result:'win'}).total,8);
 assert.equal(a.query({from:'2024',to:'2020'}).total,0);
 assert.equal(archiveFilters({from:'20'}).from,null);
 assert(a.suggest('семё','player').some(x=>x.label==='Семёнов И.'));
 assert.deepEqual(a.suggest('чемп','event').map(x=>x.label),['Чемпионат 2020']);
});
test('R40 app defaults to learned RDG, classic only on explicit opt-in; review and cache follow option',()=>{
 for(const p of [{},{aiRdgEval:false},{aiRdgEval:true},{aiClassicEval:false}])assert.equal(analysisPrefs(p).evalModel,'rdg');
 const classic=analysisPrefs({aiClassicEval:true}),learned=analysisPrefs({});
 assert.equal(classic.evalModel,'standard');
 for(const mode of ['quick','detail','deep']){assert.equal(reviewOptions(learned,mode).evalModel,'rdg');assert.equal(reviewOptions(classic,mode).evalModel,'standard');}
 assert.notEqual(analysisKey(initialState(),classic),analysisKey(initialState(),learned));
});
test('compact view preserves exact catalog metadata/row identity and filtered/sorted order across every result',async()=>{
 const {archiveRow}=await import('../js/archive-ui.js'),a=base();
 for(const f of [{},{sort:'name-desc'},{player:'семенов',result:'loss'},{result:'draw'}]){
  const v=a.view(f),expected=a.query(f,0,120).games;
  assert(v.indices instanceof Uint32Array);assert(v.catalog.table instanceof Uint32Array);assert.equal(v.catalog.table.length,8*6);
  assert.deepEqual([...v.indices].map(i=>archiveRow(v.catalog,i)),expected.map(({id,white,black,event,date,year,result})=>({id,white,black,event,date,year,result})));
  const next=a.view(f,v.token);assert.equal(next.catalog,undefined);assert.deepEqual(next.indices,v.indices);
 }
 const changed=base();assert(changed.view({},a.token).catalog);
});

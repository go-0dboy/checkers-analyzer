import test from 'node:test';import assert from 'node:assert/strict';
import {classifyMove,whiteShare,QUALITY} from '../js/move-quality.js';
import {positionKey,analysisKey,gradeKey,LruCache,mainLine,reviewKey} from '../js/analysis-cache.js';
import {initialState,getLegalMoves,makeMove,stateToFEN} from '../js/rules.js';
import {reviewPosition,analyze,gradeFromAnalysis} from '../js/ai.js';
import {parsePDN} from '../js/pdn.js';
import {makeMasterRecord,streamPDNGames,resultFor} from '../js/master-index.js';
test('move loss and WDL classes, forced and only good move',()=>{
 assert.equal(classifyMove({best:100,actual:100,count:1}).type,'forced');
 assert.equal(classifyMove({best:100,actual:100,second:90,count:2}).type,'best');
 assert.equal(classifyMove({best:100,actual:70,count:3}).type,'inaccuracy');
 assert.equal(classifyMove({best:100,actual:45,count:3}).type,'mistake');
 assert.equal(classifyMove({best:99000,actual:0,count:3,exact:true}).type,'miss');
 assert.equal(classifyMove({best:0,actual:-99000,count:3,exact:true}).type,'blunder');
 assert.equal(classifyMove({best:99000,actual:98990,count:2,exact:true}).loss,0);
 assert.equal(classifyMove({best:100,actual:100,second:0,count:2,combination:true}).type,'brilliant');
 assert.equal(whiteShare(0),50);assert(whiteShare(100)>50);assert(whiteShare(-100)<50);
});
test('cache distinguishes reversible clock, settings, incoming move; LRU bounded',async()=>{
 const s=initialState(),t={...s,reversiblePly:4},m=getLegalMoves(s)[0],after=makeMove(s,m);
 assert.notEqual(positionKey(s),positionKey(t));assert.notEqual(analysisKey(s,{depth:4}),analysisKey(s,{depth:5}));
 assert.notEqual(gradeKey(s,after,{depth:4}),gradeKey(t,after,{depth:4}));
 const l=new LruCache(2);l.set('a',1);l.set('b',2);assert.equal(l.get('a'),1);l.set('c',3);assert.equal(l.get('b'),undefined);
 const root={state:s,children:[{state:after,move:m,children:[]}]};assert.equal(mainLine(root).length,2);
 assert.equal(await reviewKey(mainLine(root),{depth:4},'quick'),await reviewKey(mainLine(root),{depth:4},'quick'));
 assert.notEqual(await reviewKey(mainLine(root),{depth:4},'quick'),await reviewKey(mainLine(root),{depth:4},'deep'));
});
test('whole review evaluates played move outside displayed MultiPV and uses real progress',()=>{
 const s=initialState(),m=getLegalMoves(s).at(-1),after=makeMove(s,m),p=[];
 const r=reviewPosition(s,after,{depth:6,timeMs:1000,lines:1},e=>p.push(e));
 assert(r.result.depth>0);assert(r.grade);assert.equal(r.result.lines.length,1);
 assert.equal(p.at(-1).percent,100);assert.equal(p.at(-1).nodes,r.result.nodes);
 assert(p.every((x,i)=>!i||x.nodes>=p[i-1].nodes));
 const all=analyze(s,{depth:4,timeMs:1000,lines:3});assert(gradeFromAnalysis(s,after,all));
});
test('master PDN streaming retains comments, variations and exact ply identity',async()=>{
 const a='[Event "Тест"]\n[White "Иванов"]\n[Black "Петров"]\n[Result "1-0"]\n\n1. a3-b4 {комментарий\n[Event "не тег"]\n} (1. c3-d4) b6-a5 1-0\n';
 const b='[Event "Вторая"]\n[Result "*"]\n\n1. c3-d4 *\n';
 const f=new Blob([a,b]);const games=[];for await(const g of streamPDNGames(f))games.push(g);
 assert.equal(games.length,2);const one=await makeMasterRecord(games[0]),two=await makeMasterRecord(games[1]);
 assert.equal(one.game.event,'Тест');assert.equal(one.game.white,'Иванов');assert.equal(one.rows.length,2);assert.equal(one.rows[0].fen,stateToFEN(initialState()));assert.equal(one.rows[0].move,'a3-b4');assert(one.game.pdn.includes('комментарий'));
 assert.equal(two.rows[0].result,'*');assert.equal(resultFor('w','*'),'unknown');assert.equal(resultFor('b','1-0'),'l');
 assert.equal((await makeMasterRecord(games[0])).game.id,one.game.id);
});

test('numeric PDN and algebraic PDN describe the same legal position',()=>{
 const a=parsePDN('[GameType "25"]\n[Result "*"]\n\n1. a3-b4 b6-a5 *');
 const n=parsePDN('[GameType "25"]\n[Result "*"]\n\n1. 21-17 9-13 *');
 assert.equal(n.skipped.length,0);assert.equal(stateToFEN(n.tree[0].state),stateToFEN(a.tree[0].state));
 assert.equal(stateToFEN(n.tree[0].children[0].state),stateToFEN(a.tree[0].children[0].state));
});

test('R6 displays exactly four categories and leaves neutral notation untouched',async()=>{
 const {visibleGrade,isError}=await import('../js/move-quality.js');
 for(const [t,c] of Object.entries({brilliant:'excellent',great:'excellent',best:'best',book:'book',mistake:'bad',blunder:'bad',miss:'bad',forced:null,good:null,inaccuracy:null})){
  assert.equal(visibleGrade({type:t})?.category??null,c);
  assert.equal(isError({type:t}),c==='bad');
 }
 const {libraryPDN}=await import('../js/library.js');
 const source={white:'Иванов',black:'Петров',result:'1-0',startPly:0,plies:[{fen:stateToFEN(initialState()),m:'a3-b4'},{m:'b6-a5'}]};
 const parsed=parsePDN(libraryPDN(source));
 assert.equal(parsed.skipped.length,0);assert.equal(parsed.headers.White,'Иванов');assert.equal(parsed.tree[0].children[0].state.plies,2);
});

test('R7 review modes have separate bounded search budgets',async()=>{
 const {reviewOptions}=await import('../js/game-review.js');
 const opts={depth:64,lines:2,timeMs:1200,hashMb:8};
 assert.equal(reviewOptions(opts,'quick').timeMs,400);
 assert.equal(reviewOptions(opts,'detail').timeMs,1200);
 assert.equal(reviewOptions(opts,'deep').timeMs,3600);
 assert.equal(reviewOptions({...opts,timeMs:10000},'deep').timeMs,20000);
 assert.equal(reviewOptions({...opts,timeMs:20000},'quick').timeMs,700);
 assert.equal(reviewOptions({...opts,timeMs:20000},'detail').timeMs,20000);
 assert.equal(reviewOptions({...opts,timeMs:20000},'deep').timeMs,20000);
 assert.equal(reviewOptions(opts,'deep').depth,64);
});


test('R8 numbered principal variation starts on correct side and full move number',async()=>{
 const {formatReviewPV}=await import('../js/game-review.js');
 assert.equal(formatReviewPV('e5-f4 e3:g5 h6:f4',{plies:21}),'11… e5-f4 12. e3:g5 h6:f4');
 assert.equal(formatReviewPV('e1-f2 f6-g5 g3-h4',{plies:20}),'11. e1-f2 f6-g5 12. g3-h4');
});

test('R8 adding a PV validates atomically, preserves mainline and deduplicates alternatives',async()=>{
 const {GameHistory}=await import('../js/history.js');
 const {moveToString}=await import('../js/rules.js');
 const p=parsePDN('[Result "*"]\n\n1. a3-b4 b6-a5 *');
 const h=new GameHistory();h.loadFromTree(p.rootState,p.tree);
 const root=h.root,original=mainLine(root),actual=original[1].move;
 const alt=getLegalMoves(root.state).find(m=>moveToString(m)!==moveToString(actual));
 const after=makeMove(root.state,alt),reply=getLegalMoves(after)[0];
 const pv=moveToString(alt)+' '+moveToString(reply);
 let notifications=0;h.onChange=()=>notifications++;
 assert.throws(()=>h.addAnalysisLine(root,pv+' a1-h8'),/Недопустимый/);
 assert.equal(root.children.length,1);assert.equal(notifications,0);
 const res=h.addAnalysisLine(root,pv);assert(res.changed&&res.alternative);
 assert.equal(notifications,1);assert.equal(root.children.length,2);
 assert.deepEqual(mainLine(root),original);assert.equal(h.current,res.node);
 assert.equal(root.children[1].children.length,1);
 const replay=h.addAnalysisLine(root,pv);assert(!replay.changed&&replay.alternative);
 assert.equal(root.children.length,2);assert.equal(root.children[1].children.length,1);
 const same=h.addAnalysisLine(root,'a3-b4 b6-a5');assert(!same.alternative);
 assert.deepEqual(mainLine(root),original);
 // An alternative after a shared first move must branch at the first difference.
 const shared=original[1],alternative=getLegalMoves(shared.state).find(m=>moveToString(m)!=='b6-a5');
 const r=h.addAnalysisLine(root,'a3-b4 '+moveToString(alternative));assert(r.alternative&&r.node.parent===shared);
 assert.deepEqual(mainLine(root),original);
});

test('R9 critical positions are selected and deeper results supersede doubtful grades',async()=>{
 const {criticalReview,verificationOptions,reconcileReview}=await import('../js/game-review.js');
 const row=(type,depth,loss=0,score=0,exact=false)=>({result:{depth,scoreWhite:score,exact},grade:{type,loss,bestWhite:score,playedWhite:score-loss}});
 const bad=row('blunder',8,120);
 assert(criticalReview(bad,null,'quick'));assert(!criticalReview(row('best',8),null,'quick'));
 assert(criticalReview(row('best',8,0,100),row('best',8,0,0),'deep'));
 assert(!criticalReview(row('blunder',0,120,99000,true),null,'deep'));
 assert.equal(verificationOptions({timeMs:400},'quick').timeMs,1200);
 assert.equal(verificationOptions({timeMs:10000},'deep').timeMs,20000);
 assert.equal(verificationOptions({timeMs:20000},'detail').timeMs,20000);
 assert.equal(reconcileReview(bad,row('best',11)).verification.status,'revised');
 assert.equal(reconcileReview(bad,row('blunder',11)).verification.status,'confirmed');
 const incomplete=reconcileReview(bad,row('best',7));assert.equal(incomplete.verification.status,'limited');assert.equal(incomplete.grade.type,'blunder');
});

test('R9 exact tablebase PV reaches legal terminal or modeled draw boundary',async()=>{
 const {readFile}=await import('node:fs/promises');const {gunzipSync}=await import('node:zlib');
 const {installSmall,installDense4}=await import('../js/verified-tablebase.js');
 const {fenToState,getGameStatus,moveToString}=await import('../js/rules.js');
 const small=gunzipSync(await readFile(new URL('../data/rd-tb-123.gz',import.meta.url)));
 await installSmall(small.buffer.slice(small.byteOffset,small.byteOffset+small.byteLength));
 const dense=gunzipSync(await readFile(new URL('../data/rd-tb-4.gz',import.meta.url)));
 await installDense4(dense.buffer.slice(dense.byteOffset,dense.byteOffset+dense.byteLength));
 const s=fenToState('W:WK29-30:BK3-4');
 const r=analyze(s,{depth:64,timeMs:300,lines:5});
 assert(r.exact&&r.nodes===0&&r.lines.length>0);
 assert(r.lines.some(l=>l.pv.split(' ').length>1));
 for(const l of r.lines){
   let pos=s;for(const san of l.pv.split(' ')){const m=getLegalMoves(pos).find(m=>moveToString(m)===san);assert(m,san);pos=makeMove(pos,m);}
   assert.equal(l.pvEnd,'draw-limit');assert(getGameStatus(pos).over&&getGameStatus(pos).winner===null);
 }
 const win=fenToState('W:WK29,K30,K31:BK3');const proof=analyze(win,{depth:64,timeMs:300,lines:1});assert(proof.exact&&proof.scoreWhite>90000);assert.equal(proof.lines[0].pvEnd,'terminal');let pos=win;for(const san of proof.lines[0].pv.split(' ')){const m=getLegalMoves(pos).find(m=>moveToString(m)===san);assert(m);pos=makeMove(pos,m);}assert.equal(getGameStatus(pos).winner,'w');
});

test('R10 progressive analysis publishes complete increasing depths and cancels cooperatively',async()=>{
 const {analyzeProgressively}=await import('../js/ai.js');
 const s=initialState(),partials=[],progress=[];
 const r=await analyzeProgressively(s,{depth:8,timeMs:1000,lines:5},p=>progress.push(p),p=>partials.push(p));
 assert(r&&r.depth>=1);assert(partials.length>=1);
 assert(partials.every((p,i)=>p.allLines.length===p.rootCount&&(!i||p.depth>partials[i-1].depth)));
 assert(progress.every((p,i)=>!i||p.nodes>=progress[i-1].nodes));
 assert.equal(progress.at(-1).percent,100);assert(r.depth>=partials.at(-1).depth);
 let stop=false;
 const interrupted=await analyzeProgressively(s,{depth:64,timeMs:3000,lines:5},null,()=>{stop=true},()=>stop);
 assert.equal(interrupted,null);
 const next=await analyzeProgressively(makeMove(s,getLegalMoves(s)[0]),{depth:4,timeMs:500,lines:3});
 assert(next&&next.depth>0&&next.lines.length===3);
});

test('R11 analysis insertion can extend a leaf, preserves existing branches and validates atomically',async()=>{
 const {GameHistory}=await import('../js/history.js');const {moveToString}=await import('../js/rules.js');
 const h=new GameHistory(),root=h.root;
 const m=getLegalMoves(root.state)[0],after=makeMove(root.state,m),reply=getLegalMoves(after)[0],pv=moveToString(m)+' '+moveToString(reply);
 assert.throws(()=>h.addAnalysisLine(root,pv+' a1-h8',{allowExtend:true}),/Недопустимый/);
 assert.equal(root.children.length,0);
 const r=h.addAnalysisLine(root,pv,{allowExtend:true});assert(r.changed&&r.extended&&!r.alternative);assert.equal(mainLine(root).length,3);
 const saved=mainLine(root).slice();const duplicate=h.addAnalysisLine(root,pv,{allowExtend:true});assert(!duplicate.changed);
 const alternative=getLegalMoves(root.state).find(x=>moveToString(x)!==moveToString(m));
 const branch=h.addAnalysisLine(root,moveToString(alternative),{allowExtend:true});assert(branch.changed&&branch.alternative&&!branch.extended);assert.deepEqual(mainLine(root),saved);
});

test('R14 recommendation arrows filter by mover-relative loss, equal outcomes and explicit preview',async()=>{
 const {recommendedArrowPlan,arrowLoss}=await import('../js/move-quality.js');
 const lines=[-.18,-.17,-.16,.10,.21,.80].map((s,i)=>({san:'m'+i,scoreWhite:Math.round(s*100),move:{path:[i,i+1]}}));
 const plan=recommendedArrowPlan(lines,'b',5);
 assert.deepEqual(plan.map(x=>x.rank),[1,2,3,4]);
 assert.deepEqual(plan.map(x=>x.loss),[0,1,2,28]);
 assert.equal(plan[0].color,'#f4c75f');assert(plan.slice(1).every(x=>x.color==='#b9c1c9'));
 assert(plan[0].width>plan[1].width&&plan[1].width>plan[2].width&&plan[2].width>plan[3].width);
 assert.equal(recommendedArrowPlan(lines,'b',2).length,2);
 const selected=recommendedArrowPlan(lines,'b',1,'m5');assert.equal(selected.length,1);assert.equal(selected[0].rank,6);assert(selected[0].preview);
 assert.equal(arrowLoss(18,17,'w'),1);assert.equal(arrowLoss(-18,-17,'b'),1);
 assert.equal(arrowLoss(99998,99981,'w'),0);assert.equal(arrowLoss(99998,0,'w'),Infinity);
 assert.equal(arrowLoss(-99998,-99981,'b'),0);assert.equal(arrowLoss(-99998,0,'b'),Infinity);
});

test('R15 time settings normalize and cache the full 20-second search budget',async()=>{
 const {normalizeAnalysisOptions,analysisPrefs}=await import('../js/analysis-options.js');
 assert.equal(normalizeAnalysisOptions({timeMs:20000}).timeMs,20000);
 assert.equal(normalizeAnalysisOptions({timeMs:30000}).timeMs,20000);
 assert.equal(analysisPrefs({aiTime:20000}).timeMs,20000);
 const s=initialState();assert.notEqual(analysisKey(s,{timeMs:10000}),analysisKey(s,{timeMs:20000}));
});

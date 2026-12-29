import test from 'node:test';
import assert from 'node:assert/strict';
import {GameHistory} from '../js/history.js';
import {parsePDN,generatePDN} from '../js/pdn.js';
import {applyResearchDiscoveries} from '../js/research-notation.js';
import {mainLine} from '../js/analysis-cache.js';
import {moveToString,getLegalMoves,makeMove} from '../js/rules.js';
import {downloadText,copyTextToClipboard} from '../js/storage.js';
const fixture='[Event "Тест"]\n[Result "1/2-1/2"]\n\n1. a3-b4 {ручной комментарий; 100% $42} b6-a5 2. c3-d4 *';
function setup(){const p=parsePDN(fixture),h=new GameHistory();h.loadFromTree(p.rootState,p.tree);return {p,h};}
const tree=n=>n.children.map(x=>({move:moveToString(x.move),annotation:x.annotation||'',before:x.commentsBefore,after:x.commentsAfter,children:tree(x)}));
test('research appends a legal alternative and preserves original game, selection and comments, idempotently',()=>{
 const {p,h}=setup(),line=mainLine(h.root);h.goToNode(line[2]);
 const d={i:0,pv:['c3-d4','b6-a5'],comment:'Исследование: проверенный вариант; результат 100% $42'};
 assert(applyResearchDiscoveries(h,line,[d])>0);
 assert.equal(h.current,line[2]);assert.deepEqual(mainLine(h.root),line);
 assert.equal(h.root.children.length,2);assert.equal(h.root.children[1].children.length,1);
 assert.equal(applyResearchDiscoveries(h,line,[d]),0);
 assert.equal(applyResearchDiscoveries(h,line,[{...d,pv:['c3-d4','a1-h8']}]),0);
 const pdn=generatePDN(h,{...p.headers,White:'А "Б" \\ В',Result:'1/2-1/2'});
 const again=parsePDN(pdn),copy=new GameHistory();copy.loadFromTree(again.rootState,again.tree);
 assert.equal(again.skipped.length,0);assert.equal(again.headers.White,'А "Б" \\ В');assert.equal(again.result,'1/2-1/2');
 assert.deepEqual(tree(copy.root),tree(h.root));assert.equal(applyResearchDiscoveries(copy,mainLine(copy.root),[d]),0);
});
test('PDN preserves start-on-black, before/after comments, nested branches and single current FEN',()=>{
 const p=parsePDN('[SetUp "1"]\n[FEN "B:W23:B9"]\n[Result "*"]\n\n1... b6-a5 {после} 2. {до; 10% $42} e3-f4 (2. e3-d4 {ветвь}) *');
 const h=new GameHistory();h.loadFromTree(p.rootState,p.tree);assert.equal(p.skipped.length,0);
 const pdn=generatePDN(h,p.headers);
 assert.equal((pdn.match(/\[FEN/g)||[]).length,1);assert.match(pdn,/1\.\.\./);
 const again=parsePDN(pdn),copy=new GameHistory();copy.loadFromTree(again.rootState,again.tree);
 assert.deepEqual(tree(copy.root),tree(h.root));assert.equal(again.skipped.length,0);
});
test('native clipboard and file export carry identical UTF-8 PDN, errors not silent',async()=>{
 const {p,h}=setup(),text=generatePDN(h,p.headers);let bytes=[],clip;
 globalThis.CheckersAndroid={begin:()=>true,append:s=>{bytes.push(Buffer.from(s,'base64'));return true;},finish:()=>{queueMicrotask(()=>globalThis.__checkersSaveFinished('saved'));return true;},abort(){},copy:s=>{clip=s;return true;}};
 try{assert.equal(await downloadText('test.pdn',text),'fs');await copyTextToClipboard(text);
 assert.equal(Buffer.concat(bytes).toString('utf8'),clip);assert.equal(clip,text);assert.equal(parsePDN(clip).skipped.length,0);
 globalThis.CheckersAndroid.copy=()=>false;await assert.rejects(copyTextToClipboard(text),/Не удалось/);
 }finally{delete globalThis.CheckersAndroid;}
});

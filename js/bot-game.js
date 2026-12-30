import {getLegalMoves,getGameStatus} from './rules.js';
import {normalizeAnalysisOptions} from './analysis-options.js';

export const PLAY_MODES=Object.freeze({humanWhite:'wb',humanBlack:'bw',bots:'bb'});
export const validMode=m=>Object.values(PLAY_MODES).includes(m);
export function botTurn(mode,turn){return mode==='bb'||mode==='bw'&&turn==='w'||mode==='wb'&&turn==='b';}
export function legalBotMove(state,m){
 if(!m||!Array.isArray(m.path)||!Array.isArray(m.captures))return null;
 return getLegalMoves(state).find(x=>x.path.length===m.path.length&&x.path.every((s,i)=>s===m.path[i])&&x.captures.length===m.captures.length&&x.captures.every((s,i)=>s===m.captures[i]))||null;
}
export function openingEligible(state){
 return state.plies<12&&state.board.filter(Boolean).length>=20&&!state.board.some(x=>x==='W'||x==='B')&&!getLegalMoves(state).some(x=>x.isCapture);
}
export function chooseBotLine(state,result,random=Math.random){
 const lines=result?.lines||[],best=lines[0];if(!best)return null;
 if(!openingEligible(state)||!result.depth||result.exact||Math.abs(best.scoreWhite)>90000)return best;
 const sign=state.turn==='w'?1:-1;
 const close=lines.filter(l=>Number.isFinite(l.scoreWhite)&&Math.abs(l.scoreWhite)<=90000&&sign*(best.scoreWhite-l.scoreWhite)<=35&&legalBotMove(state,l.move));
 if(close.length<2)return best;
 // Prefer the strongest move, but give other close moves real chances.
 const weights=close.map(l=>Math.max(1,36-Math.max(0,sign*(best.scoreWhite-l.scoreWhite))));
 let pick=random()*weights.reduce((a,b)=>a+b,0);
 for(let i=0;i<close.length;i++){pick-=weights[i];if(pick<0)return close[i];}
 return close.at(-1);
}
export function lastMainNode(root){let n=root;while(n.children[0])n=n.children[0];return n;}
// If the cursor is an ancestor of the current game tip, follow its actual
// branch rather than children[0] (which may be the original recorded line).
export function childTowardTip(cursor,tip){
 for(let n=tip;n&&n!==cursor;n=n.parent)if(n.parent===cursor)return n;
 return null;
}
export function playingStatus(node){return getGameStatus(node.state);}

// Own one persistent worker while playing. Terminate on cancellation rather
// than allow a blocking search to deliver a move into a different game.
export class BotGame{
 constructor({node,root,tip=null,options,onMove,onStatus,random=Math.random,createWorker=()=>new Worker('js/ai-worker.js',{type:'module'}),delay=220}){
   Object.assign(this,{node,root,tip,options,onMove,onStatus,random,createWorker,delay});
   this.mode=null;this.paused=false;this.lastTablebaseAt=null;this.lastBookAt=null;this.worker=null;this.job=null;this.seq=0;this.timer=null;this.watch=null;
 }
 start(mode){if(!validMode(mode))throw Error('Неизвестный режим игры');this.stop();this.mode=mode;this.paused=false;}
 stop(){this.cancel();this.mode=null;this.paused=false;this.lastTablebaseAt=null;this.lastBookAt=null;}
 cancel(){clearTimeout(this.timer);clearTimeout(this.watch);this.timer=this.watch=null;this.job=null;this.seq++;if(this.worker){this.worker.terminate();this.worker=null;}}
 pause(){if(!this.mode)return;this.paused=true;this.cancel();this.update();}
 resume(){if(!this.mode)return;this.paused=false;this.update();}
 get atEnd(){return this.node()===(this.tip?this.tip():lastMainNode(this.root()));}
 // Browsing pauses only the bot. A human can choose a continuation directly
 // on their own turn; explicit pause at the live tip still requires resume.
 canHuman(){return !!this.mode&&(!this.atEnd||!this.paused)&&!playingStatus(this.node()).over&&!botTurn(this.mode,this.node().state.turn);}
 prepareHumanMove(){
  if(!this.canHuman())return false;
  // Stop the old session before committing the alternative. Do not call
  // resume()/update() at the old node: onChange rebases the tip atomically.
  if(!this.atEnd){this.cancel();this.paused=false;}
  return true;
 }
 emit(text,percent=0){this.onStatus({text,percent,thinking:!!this.job,paused:this.paused});}
 update(){
  if(!this.mode)return;
  const n=this.node(),status=playingStatus(n);
  if(!this.atEnd){this.paused=true;this.cancel();this.emit(status.over?'Просмотр партии · позиция завершена':this.canHuman()?'Ваш ход · можно изменить':this.mode==='bb'?'Просмотр партии · ▶ продолжить':'Ход бота · назад или ▶');return;}
  if(status.over){if(this.job)this.cancel();this.emit(status.winner?'Победа '+(status.winner==='w'?'белых':'чёрных'):'Ничья · '+status.reason,100);return;}
  if(this.paused){this.emit('Пауза');return;}
  if(!botTurn(this.mode,n.state.turn)){if(this.job)this.cancel();this.emit(this.lastTablebaseAt&&n.parent===this.lastTablebaseAt?'Ваш ход · ход бота по базе':this.lastBookAt&&n.parent===this.lastBookAt?'Ваш ход · по дебютной книге':'Ваш ход');return;}
  if(this.job?.node===n)return;
  if(this.job)this.cancel();
  const job={id:++this.seq,node:n};this.job=job;this.emit('Бот думает…');
  this.timer=setTimeout(()=>{this.timer=null;this.search(job);},this.delay);
 }
 valid(job){return this.job===job&&this.mode&&!this.paused&&this.atEnd&&this.node()===job.node&&!playingStatus(job.node).over&&botTurn(this.mode,job.node.state.turn);}
 search(job){
  if(!this.valid(job))return;
  const moves=getLegalMoves(job.node.state);
  if(moves.length===1){this.finish(job,moves[0]);return;}
  const preferences=this.options();const opts={...normalizeAnalysisOptions(preferences),openingBook:preferences.openingBook!==false,lines:openingEligible(job.node.state)?5:1};
  try{
   if(!this.worker){
    const w=this.createWorker();this.worker=w;
    w.onmessage=e=>{if(this.worker===w)this.message(e.data||{});};
    w.onerror=()=>{if(this.worker===w)this.fail('Ошибка движка');};
   }
   this.watch=setTimeout(()=>{if(this.valid(job))this.fail('Движок не отвечает');},opts.timeMs+20000);
   this.worker.postMessage({type:'bot',id:job.id,state:job.node.state,opts});
  }catch(e){this.fail('Не удалось запустить движок');}
 }
 message(d){
  const job=this.job;if(!job||d.id!==job.id||!this.valid(job))return;
  if(d.type==='progress'){this.emit('Бот думает…',Math.min(99,Number(d.percent)||0));return;}
  if(d.error){this.fail(d.error);return;}
  if(d.result)this.finish(job,chooseBotLine(job.node.state,d.result,this.random)?.move,d.result.source==='tablebase'&&d.result.nodes===0,d.result.source==='book');
 }
 finish(job,m,tablebase=false,book=false){
  if(!this.valid(job))return;
  const move=legalBotMove(job.node.state,m);
  if(!move){this.fail('Движок не вернул допустимый ход');return;}
  clearTimeout(this.watch);this.watch=null;this.job=null;this.lastTablebaseAt=tablebase?job.node:null;this.lastBookAt=book?job.node:null;
  this.onMove(move); // sync() starts the next turn, without a second engine.
 }
 fail(text){this.paused=true;this.cancel();this.emit(text+' · Продолжить');}
}

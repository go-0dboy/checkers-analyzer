import {tacticalInfo} from './review-facts.js';
// Initial heuristics for Russian draughts; not a calibrated Elo/WDL model.
const outcome=s=>s>90000?1:s<-90000?-1:0;
export const QUALITY={
 brilliant:{symbol:'!!',label:'Блестящий',cls:'brilliant'},great:{symbol:'!',label:'Сильный',cls:'great'},
 best:{symbol:'★',label:'Лучший',cls:'good'},good:{symbol:'✓',label:'Хороший',cls:'good'},
 forced:{symbol:'↪',label:'Вынужденный',cls:'forced'},book:{symbol:'Т',label:'Теоретический',cls:'book'},
 inaccuracy:{symbol:'?!',label:'Неточность',cls:'ok'},mistake:{symbol:'?',label:'Ошибка',cls:'bad'},
 blunder:{symbol:'??',label:'Грубая ошибка',cls:'blunder'},provisional:{symbol:'',label:'Оценка требует проверки',cls:'event'},unverified:{symbol:'',label:'Исход не подтверждён',cls:'event'},miss:{symbol:'⚠',label:'Упущенный выигрыш',cls:'blunder'}
};
export function classifyMove({best,actual,second=null,count,exact=false,forced=false,book=false,combination=false,bestFact=null,actualFact=null,secondFact=null,allKnown=exact}){
 const pairKnown=!!bestFact?.verified&&!!actualFact?.verified;
 const legacy=!bestFact&&!actualFact;
 const bestOut=pairKnown?bestFact.wdl:outcome(best),actualOut=pairKnown?actualFact.wdl:outcome(actual);
 const decisive=pairKnown||exact||Math.abs(best)>90000||Math.abs(actual)>90000;
 const loss=decisive?(bestOut>actualOut?(bestOut-actualOut)*200:0):Math.max(0,best-actual);
 let type;
 if(forced||count===1)type='forced';
 else if(bestOut===1&&actualOut<1&&decisive&&(pairKnown||legacy))type='miss';
 else if(bestOut>actualOut&&decisive)type='blunder';
 else if(!legacy&&bestFact?.verified&&!actualFact?.verified&&loss<=15)type='unverified';
 else if(loss<=3){
   const only=second!==null&&(decisive?(legacy?outcome(second)<bestOut:allKnown&&!!bestFact?.verified&&!!secondFact?.verified&&secondFact.wdl<bestFact.wdl):best-second>=90);
   type=combination&&only?'brilliant':only?'great':book?'book':'best';
 }else if(loss<=15)type=book?'book':'good';
 else if(loss<=40)type='inaccuracy';
 else if(loss<=90)type='mistake';
 else type='blunder';
 return {type,loss,...QUALITY[type],best,actual,exact,decisive};
}
// Distinguish the raw numerical category from reliable review evidence.
// A score scale or one horizon cannot establish a bad move. Preserve exact
// WDL, and let provisional numeric errors request a second pass without
// being rendered as red annotations.
export function stabilizeGrade(g,{rounds=g?.stability?.rounds||[],model=g?.stability?.model||'strategic',reference=g?.stability?.reference||null,disagreement=false}={}){
 if(!g)return g;
 const raw=g.rawType||g.type,proven=g.bestFact?.verified&&g.playedFact?.verified;
 const stability={rounds,model,reference};
 const out={...g,rawType:raw,stability};
 if(proven||g.exact||raw==='forced')return {...out,type:raw,...QUALITY[raw],needsVerification:false};
 const serious=['mistake','blunder','miss'].includes(raw);
 const recent=rounds.slice(-2);
 const threshold=raw==='mistake'?41:91;
 // Exact win/loss claims require actual proof, not a selective mate-band estimate.
 const numericStable=recent.length===2&&recent[1].depth>recent[0].depth&&recent[0].depth>=6&&recent.every(x=>x.numeric&&x.loss>=threshold);
 const referenceOK=model!=='rdg-hce-experimental'||reference?.completed&&reference.loss>=threshold&&reference.depth>=Math.max(6,Math.min(12,(g.depth||0)-2));
 if(serious&&(!numericStable||!referenceOK||g.decisive||disagreement))
   return {...out,type:g.decisive?'unverified':'provisional',...QUALITY[g.decisive?'unverified':'provisional'],needsVerification:true};
 if(['great','brilliant'].includes(raw)&&!g.decisive&&!(recent.length===2&&recent.every(x=>x.numeric&&x.loss<=3&&x.gap>=90)))
   return {...out,type:'best',...QUALITY.best,needsVerification:true};
 return {...out,type:raw,...QUALITY[raw],needsVerification:false};
}
export function isError(g){return !!g&&['mistake','blunder','miss'].includes(g.type);}
export function displayScore(score){
 return score>90000?'В+':score< -90000?'Ч+':(score>0?'+':'')+(score/100).toFixed(2);
}
export function whiteShare(score){return Math.abs(score)>90000?(score>0?100:0):50+50*Math.tanh(score/340);}

// Four educational categories; neutral moves remain unmarked.
export const REVIEW_QUALITY={
 bad:{label:'Плохой',cls:'bad'}, excellent:{label:'Отличный',cls:'excellent'},
 best:{label:'Лучший',cls:'best'}, book:{label:'Теоретический',cls:'book'}
};
export function visibleGrade(g){
 if(!g)return null;
 const type=['mistake','blunder','miss'].includes(g.type)?'bad':['brilliant','great'].includes(g.type)?'excellent':['best','book'].includes(g.type)?g.type:null;
 if(type)return {...g,...REVIEW_QUALITY[type],category:type};
 if(g.type==='unverified')return {...g,label:'Исход не подтверждён',cls:'event',category:'event'};
 if(g.combo43?.missed)return {...g,label:'Упущенная комбинация',cls:'event',category:'event'};
 const event=tacticalInfo(g);
 if(event.highlight)return {...g,label:event.label,cls:'event',category:'event'};
 return null;
}

// Visual filter for arrows, not a calibrated probability or grading rule.
// Evaluations are white-positive; compare from the side to move.
export const ARROW_LOSS_LIMIT=35;
export const BEST_ARROW_COLOR='#f4c75f';
export const ALT_ARROW_COLOR='#b9c1c9';
export const PLAYED_ARROW_COLOR='#35aaf2';
export function arrowLoss(best,other,turn){
 if(!Number.isFinite(best)||!Number.isFinite(other))return Infinity;
 const sign=turn==='b'?-1:1,a=sign*best,b=sign*other;
 const ao=outcome(a),bo=outcome(b);
 if(ao!==bo)return ao>bo?Infinity:0;
 // A proved WDL outcome or mate band isn't a material-score difference.
 // Within the same outcome don't visually magnify differences in DTM.
 return ao!==0?0:Math.max(0,a-b);
}
export function recommendedArrowPlan(lines,turn,limit=3,selectedSan=null){
 if(!lines?.length)return [];
 const cap=Math.max(1,Math.min(5,Math.trunc(Number(limit))||3));
 const selected=selectedSan===null?-1:lines.findIndex(l=>l.san===selectedSan);
 const items=lines.map((line,i)=>{
   const guaranteed=lines[0].fact?.verified&&lines[0].fact.wdl*(turn==='b'?-1:1)>=0;
   const speculative=guaranteed&&!line.fact?.verified;
   const loss=i===0?0:speculative?Infinity:arrowLoss(lines[0].scoreWhite,line.scoreWhite,turn);
   const preview=i===selected;
   return {move:line.move,rank:i+1,kind:'recommended',color:i===0?BEST_ARROW_COLOR:ALT_ARROW_COLOR,
     width:(i===0||preview)?0.05:.04-.022*Math.min(1,loss/ARROW_LOSS_LIMIT),loss,preview};
 });
 if(selected>=0)return [items[selected]];
 return items.filter(x=>x.rank===1||x.loss<=ARROW_LOSS_LIMIT).slice(0,cap);
}

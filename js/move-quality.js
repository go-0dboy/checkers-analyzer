// Initial heuristics for Russian draughts; not a calibrated Elo/WDL model.
const outcome=s=>s>90000?1:s<-90000?-1:0;
export const QUALITY={
 brilliant:{symbol:'!!',label:'Блестящий',cls:'brilliant'},great:{symbol:'!',label:'Сильный',cls:'great'},
 best:{symbol:'★',label:'Лучший',cls:'good'},good:{symbol:'✓',label:'Хороший',cls:'good'},
 forced:{symbol:'↪',label:'Вынужденный',cls:'forced'},book:{symbol:'Т',label:'Теоретический',cls:'book'},
 inaccuracy:{symbol:'?!',label:'Неточность',cls:'ok'},mistake:{symbol:'?',label:'Ошибка',cls:'bad'},
 blunder:{symbol:'??',label:'Грубая ошибка',cls:'blunder'},miss:{symbol:'⚠',label:'Упущенный выигрыш',cls:'blunder'}
};
export function classifyMove({best,actual,second=null,count,exact=false,forced=false,book=false,combination=false}){
 const bestOut=outcome(best),actualOut=outcome(actual);
 const decisive=exact||Math.abs(best)>90000||Math.abs(actual)>90000;
 const loss=decisive?(bestOut>actualOut?(bestOut-actualOut)*200:0):Math.max(0,best-actual);
 let type;
 if(forced||count===1)type='forced';
 else if(bestOut===1&&actualOut<1&&decisive)type='miss';
 else if(bestOut>actualOut&&decisive)type='blunder';
 else if(loss<=3){
   const only=second!==null&&(decisive?outcome(second)<bestOut:best-second>=90);
   type=combination&&only?'brilliant':only?'great':book?'book':'best';
 }else if(loss<=15)type=book?'book':'good';
 else if(loss<=40)type='inaccuracy';
 else if(loss<=90)type='mistake';
 else type='blunder';
 return {type,loss,...QUALITY[type],best,actual,exact,decisive};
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
 return type?{...g,...REVIEW_QUALITY[type],category:type}:null;
}

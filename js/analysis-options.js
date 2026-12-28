/** Engine-specific parameters. Normalize at both the UI and worker boundary. */
const integer=(v,fallback,min,max)=>Number.isFinite(Number(v))&&v!==null&&v!==''?Math.max(min,Math.min(max,Math.trunc(Number(v)))):fallback;
export const MAX_ANALYSIS_TIME_MS=20000;
export const HASH_SIZES=Object.freeze([4,8,16,32]);
export function normalizeAnalysisOptions(o={}){
  const hash=Number(o.hashMb);
  return {...(o.engine==='rust'?{engine:'rust'}:{}),depth:integer(o.maxDepth??o.depth,12,1,64),timeMs:integer(o.timeMs,1200,1,MAX_ANALYSIS_TIME_MS),
    lines:integer(o.lines,8,1,12),hashMb:HASH_SIZES.includes(hash)?hash:8};
}
export function analysisPrefs(p={}){
  const engine=p.aiEngine==='rust'?'rust':'js';
  const q=engine==='rust'?(p.rustSearch||{}):p;
  return {...normalizeAnalysisOptions({engine,depth:q.analysisDepth,timeMs:q.aiTime,lines:q.aiLines,hashMb:q.aiHashMb}),engine,
    enabled:p.analysisOn!==false,grade:p.aiGrade!==false,arrow:p.aiArrow!==false,knowledge:p.aiKnowledge!==false};
}

/** Engine-specific parameters. Normalize at both the UI and worker boundary. */
const integer=(v,fallback,min,max)=>Number.isFinite(Number(v))&&v!==null&&v!==''?Math.max(min,Math.min(max,Math.trunc(Number(v)))):fallback;
export const HASH_SIZES=Object.freeze([4,8,16,32]);
export function normalizeAnalysisOptions(o={}){
  const hash=Number(o.hashMb);
  return {depth:integer(o.maxDepth??o.depth,12,1,32),timeMs:integer(o.timeMs,1200,1,10000),
    lines:integer(o.lines,8,1,12),hashMb:HASH_SIZES.includes(hash)?hash:8,
    useTablebase:o.useTablebase!==false};
}
export function analysisPrefs(p={}){
  return {...normalizeAnalysisOptions({depth:p.analysisDepth,timeMs:p.aiTime,lines:[1,3,5,8,12].includes(Number(p.aiLines))?Number(p.aiLines):8,hashMb:p.aiHashMb,useTablebase:p.aiTablebase}),
    enabled:p.analysisOn!==false,grade:p.aiGrade!==false,arrow:p.aiArrow!==false,knowledge:p.aiKnowledge!==false};
}

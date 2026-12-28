// Offline regression over every position of the bundled library, using the R19-corrected JS 0.4.1.
import fs from 'node:fs';import assert from 'node:assert/strict';
import {fenToState,getLegalMoves,nameToIdx,makeMove,stateToFEN} from '../js/rules.js';
const games=JSON.parse(fs.readFileSync(new URL('../data/games.json',import.meta.url),'utf8')).games;
let positions=0,legalRoutes=0,transitions=0;
for(const game of games)for(let i=0;i<game.plies.length;i++){
  const row=game.plies[i],state=fenToState(row.fen),moves=getLegalMoves(state);
  positions++;legalRoutes+=moves.length;
  const path=row.m.toLowerCase().split(/[-:x×]/).map(nameToIdx);
  const candidates=moves.filter(m=>m.from===path[0]&&m.to===path.at(-1)&&(path.length===2||path.every((sq,j)=>m.path[j]===sq)));
  assert(candidates.length,game.sig+' '+i+' '+row.m);
  if(i+1<game.plies.length){
    const expected=stateToFEN(fenToState(game.plies[i+1].fen));
    assert(candidates.some(m=>stateToFEN(makeMove(state,m))===expected),game.sig+' '+i+' next position');
    transitions++;
  }
}
console.log({games:games.length,positions,legalRoutes,transitions});

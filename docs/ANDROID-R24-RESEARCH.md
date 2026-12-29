# R24 research mode (draft)

Independent experimental mode in the Review tab; ordinary R23 analysis,
ratings, cache revision, notation and RDG evaluation remain unchanged.

- 5/15/30 minute budget; cooperative worker slices, pause and continuation
  of the same budget (rather than restarting the calculation). Checkpoint
  and graph are stored in IndexedDB; reopen the mode to inspect previous results.
- Same exact boards and side to move can share verified knowledge between
  games only if the relevant draw history and counters match. Irreversible
  man moves reset repetition history. Material changes reset material counters.
  The key uses lossless packed bitboards, not a probabilistic hash.
- Two independent WDL predicates, unknown remains unknown. All legal
  replies for universal proof, a witness for existential proof. Imported
  proofs must replay successfully; unmatched or corrupt global data cannot
  certify an outcome. Global records are written with version/profile
  prefixes in the existing kv store; checkpoints and dependencies commit
  in one transaction. No network is needed.
- Working proof graph uses 30,000-record and 8 MiB estimated record cap;
  disposable unknown states have a separate estimated 2 MiB cap. Pinned
  proof dependencies survive compaction. The on-disk database accumulates
  proofs; an export/size-management UI and RDG game index are future work.
  These limits do not represent total JavaScript/WebView memory.
- Raw WDL/DTM access reuses the existing verified dense/compact tables.
  The legacy 30-ply guard remains in ordinary search. Short fresh DTM
  <=9 is certified under the research profile; a theoretical decisive
  outcome otherwise supplies a one-sided bound only.
- Model profile: deterministic part of the FSR 2022 rules, sections
  5.4.12 and 6.1.8. Different clocks for unchanged material, quiet king
  moves, special dominance endings and repetition. A third repetition
  is treated as automatically claimed in this analysis. The five-move
  exception (6.1.8.5) is conservative; subjective referee adjudication
  (6.1.8.7), tournament clocks and agreement are outside this profile.
  No proof from R23 or a different rules/tablebase version is imported.
  A position entered from a FEN starts with fresh history.
  [Approved rules PDF](https://shashki.spb.ru/wp-content/uploads/2023/08/%D0%9F%D1%80%D0%B0%D0%B2%D0%B8%D0%BB%D0%B0-%D1%88%D0%B0%D1%88%D0%BA%D0%B8-2022-%D0%BE%D1%82-17-%D0%BC%D0%B0%D1%80%D1%82%D0%B0-2022.pdf#page=46).
- The research display does not reclassify ordinary game moves. Unique
  win/draw only if every other legal move is proven strictly worse;
  incomplete alternatives are not called losses. Results use existing
  visual language and route arrows. Live analysis is blocked while
  the research worker is active.

Verification: 72 Node tests passed; secure Android asset-origin browser
simulation includes worker, pause/resume with same target and verified
cross-game reuse, plus existing navigation, ordinary review, tables and
PDN tests. Private 51-position control game, 40 s local JS research:
9 resolved root outcomes, 33 resolved moves, one unique drawing move,
reload reproduced all result rows. Private PDN and proof data are not
part of this repository. This is a test build, not a device benchmark.

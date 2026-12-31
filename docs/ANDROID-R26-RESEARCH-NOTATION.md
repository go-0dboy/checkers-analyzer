# Android R26 — research variations and lossless PDN round trips
Historical release: research was removed in R27; PDN fixes remain.

The ordinary review modes, grades and settings are unchanged. The separate
research worker reports independently verified conclusions at pause/completion.
The notation consumes those conclusions only for the matching original game:
a legal representative continuation is attached as an alternative, or a comment
is added to the recorded move if the continuation is already present. The
recorded main line, result, selection and existing annotations are not replaced.
Repeated delivery/re-import does not duplicate identical lines/comments.
A continuation is an illustrated certificate path, not the complete minimax
strategy. Unknown moves are not asserted to be lost, drawn or uniquely inferior.
Already-covered four-piece roots and forced moves are excluded from discoveries;
late tablebase facts remain usable in certificates. This change does not alter
the experimental search strategy (targeted proof search is evaluated separately).
The research game is backed up locally before starting and after merging,
so reopening a closed Activity can restore it, alongside the native service
checkpoint. Explicit loading of a different game clears this automatic backup;
it never overwrites an open different game. Saving remains explicit in PDN.

PDN fixes:
- preserve semicolon, percentage and NAG-looking text inside brace comments;
- keep numbered before-move comments attached to the correct move;
- preserve custom tags and escape quote/backslash tag values;
- respect movetext result at import; write only one correct SetUp/FEN pair;
- generate both file and clipboard from the same current tree; native clipboard
  errors are reported and large text must use file export rather than risking
  an Android Binder transaction failure.

The offline Android service test simulates closure/reopening, injects a synthetic
legal result to check transport/notation merge, and compares UTF-8 file bytes
with clipboard content before reparsing. Actual certificate extraction was
separately exercised privately on a seven-piece research position. No private
game, proof database or signing materials are included in the repository.
Physical Android system-picker/clipboard/service verification remains required.

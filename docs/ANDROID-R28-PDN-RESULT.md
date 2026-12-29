# Android R28 — preserve the result when continuing a game

Completing the main line of an unfinished imported PDN in game mode now records
the actual result in the headers and the exported movetext. The result comes
from history-aware game status, not a heuristic engine evaluation. A recorded
final result is preserved; a terminal side variation receives a comment without
changing the result of the main line. Metadata is refreshed immediately.

Regression: from `[FEN "b:W22,29,32:B11,14"]`, continue `1... c5-d4 *` with
the bot; the only move `2. c3:e5:g7` wins. Verify both actual save buttons
through the native bridge, identical exported PDN, successful reimport, and
preservation of a recorded draw or separate unfinished main line.

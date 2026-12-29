# Android R27 — game with bot instead of experimental research

The ordinary Analysis and Review functions are unchanged. The research tab,
worker, proof-session code, background Android service, permissions and cache
entries were removed. Prior experimental commits remain in Git history; previous
PDN files are not modified, and the legacy local research-game working copy is
restored once on upgrade. R26 PDN fixes (comments, tags, FEN, branches, UTF-8
clipboard/file output and re-import) are retained with generic regression tests.

Main menu: **Играть с ботом** (Человек – Бот, Бот – Человек, Бот – Бот).
A game starts at the currently displayed position, including a selected earlier
move, variation or applied setup. The existing game tree is preserved; a different
move becomes a variation rather than replacing the original. New game resets to
the standard initial position using the selected play mode. Switching to analysis
stops the bot and retains the current tree. A pause/resume control is available,
navigation to a previous move pauses the game, and resume returns to the live
tip. The bot pauses on backgrounding or opening settings/saving/loading.
No analysis recommendations or review calculations run simultaneously in play.

The same JS engine and always-on verified 1–4 piece tablebases are used. Bot time,
depth, hash size and evaluator come from current engine settings, regardless of
whether live Analysis is enabled. Forced routes are played atomically; all
returned moves are verified against the current legal move list, and obsolete
worker replies cannot change a different game. The game ends on no legal moves,
the existing 30 reversible half-move limit, or threefold position repetition.
Other tournament-specific draw conditions still require separate implementation.

Opening variety: for early positions (first 12 half-moves, at least 20 pieces,
no kings and no mandatory capture) compare up to five engine lines at the same
completed depth. Randomly choose among lines no more than 0.35 evaluation units
below the best, with greater weight for stronger moves. No randomization for
exact results, forced captures, incomplete search or later positions. A direct
check at 700 ms produced five eligible first moves for White and five replies
for Black. This is limited randomization, not a new opening book.

Tests: native bridge/PDN regression, all three bot assignments, selected middle
node and original variation, cancellation of obsolete worker responses,
continuous self-play, forced multi-capture and repetition, legal opening
alternatives, real Android asset/WebView simulation, ordinary Review.
Real device confirmation remains pending.

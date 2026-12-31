# Android R31 — rewind and continue on another branch

When manually navigating away from the current game tip, pause and cancel the
bot job. The play triangle says "Продолжить отсюда" at a selected nonterminal
historic position. Activating it makes that node the current game tip without
deleting, copying or replacing any old moves. The selected mode controls whose
turn is played. An identical move reuses its existing child; a different move
becomes a sibling variation. A stale worker cannot write into the resumed game.

The forward arrow follows the active branch whenever the displayed position is
an ancestor of the active tip; elsewhere it follows the displayed variation.
End takes the cursor to the current game's tip rather than the last move of the
original main line, without automatically restarting the bot. Keyboard Home,
End, Left and Right use the same routes (and do not navigate in setup).
A completed game still allows rewind and resume from a nonterminal position;
a terminal selected position never starts a new search. The recorded PDN result
and original main line remain intact when a different branch finishes.

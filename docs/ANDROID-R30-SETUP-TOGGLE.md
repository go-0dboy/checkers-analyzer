# Android R30 — setup piece toggle

In setup, selecting a piece tool and tapping a dark square places that piece.
Tapping the same piece again removes it. Selecting a different piece replaces
the old one. Compare the effective piece after automatic promotion at the end
rank. The dedicated eraser remains idempotent; light squares are not edited.
The FEN view is updated immediately. Cancel keeps the original position.

Bot navigation and preservation of branches are unchanged from R28/R29.
A selected historical position can already be played from by choosing the
same play mode again; a different move creates a variation.

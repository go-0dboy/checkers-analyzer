# Android R29 — bottom navigation

The app now has one bottom navigation bar, in the order Menu, the enabled
content tabs (their configurable order is preserved), Settings. Each item
uses a vector icon and a small label; the selected item uses the active
theme's accent. The main menu opens upward from the left without covering
the bar. In setup only the Tags tab is shown; in bot play only Notation.
The previously selected analysis tab is restored when leaving these modes.

The existing game navigation (new game, first/previous/next/last move,
flip board) is directly above the board. The setup piece tools move there
too, while turn choice, Apply/Cancel and FEN stay below the board. No
duplicate panel headers or scrolling tab row remain. Content has its own
scrollable area above the fixed-in-layout navigation; notices appear above it.
The bar has safe-area padding for browser use and respects the Android
app's existing immersive handling. Board themes, coordinates, analysis,
review, game, PDN and settings remain unchanged.

Navigation geometry and actual panel selection tested at 320x568, 360x640,
390x800, 430x932 and 1280x800, including changing tab visibility/order,
setup, bot mode, and return to analysis.

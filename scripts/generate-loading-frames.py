#!/usr/bin/env python3
"""Generate the native loading board's synchronized, seamless eight-move loop."""
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "android/res/drawable"
# White moves from lower left to upper right; Black is its 180-degree mirror.
# The second half continues swapping the roles, without a jump or pause.
ROUTE = [(0, 3), (1, 2), (1, 1), (2, 1), (3, 0),
         (2, 1), (2, 2), (1, 2), (0, 3)]
STEPS = 4
DURATION_MS = 80
NS = 'xmlns:android="http://schemas.android.com/apk/res/android"'

def circle(x, y, radius):
    return f"M{x-radius:.3f},{y:.3f} a{radius},{radius} 0 1,0 {2*radius},0 a{radius},{radius} 0 1,0 {-2*radius},0 z"

def frame(x, y):
    lines = [f'<vector {NS} android:width="112dp" android:height="112dp" android:viewportWidth="112" android:viewportHeight="112">',
             '<path android:fillColor="#946b37" android:pathData="M0,0 L112,0 L112,112 L0,112 Z"/>']
    for row in range(4):
        for col in range(4):
            color = "#e7d2a4" if (row+col)%2 == 0 else "#765332"
            lines.append(f'<path android:fillColor="{color}" android:pathData="M{4+26*col},{4+26*row} h26 v26 h-26 z"/>')
    for px, py, fill, ring in [(x,y,"#f6ead0","#b58f50"), (112-x,112-y,"#221811","#b99255")]:
        lines.append(f'<path android:fillColor="{fill}" android:pathData="{circle(px,py,10)}"/>')
        lines.append(f'<path android:strokeColor="{ring}" android:strokeWidth="1.5" android:fillColor="#00000000" android:pathData="{circle(px,py,7)}"/>')
    return "\n".join(lines+["</vector>"])+"\n"

def main():
    names = []
    for a,b in zip(ROUTE,ROUTE[1:]):
        for i in range(STEPS):
            t=i/STEPS
            x=17+26*(a[0]+(b[0]-a[0])*t)
            y=17+26*(a[1]+(b[1]-a[1])*t)
            name=f"loading_frame_{len(names):02d}"
            names.append(name)
            (OUT/(name+".xml")).write_text(frame(x,y), encoding="utf-8")
    lines=[f'<animation-list {NS} android:oneshot="false">']
    lines += [f'    <item android:drawable="@drawable/{name}" android:duration="{DURATION_MS}"/>' for name in names]
    (OUT/"loading_frames.xml").write_text("\n".join(lines+["</animation-list>"])+"\n", encoding="utf-8")

if __name__ == "__main__":
    main()

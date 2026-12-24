import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const text=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('R14 background animation starts only after window focus; R12 startup and recovery retained',()=>{
 const java=text('android/src/org/checkers/analyzer/MainActivity.java');
 const start=java.slice(java.indexOf('private void startWeb()'),java.indexOf('private AnimationDrawable findLoadingAnimation'));
 assert.match(start,/web = new WebView\(this\);[\s\S]*web\.setAlpha\(0f\);[\s\S]*setContentView\(web\);[\s\S]*configureWeb\(\);/);
 assert(!/startLoadingIndicator|postOnAnimation|FrameLayout|LoadingView/.test(start));
 const focus=java.slice(java.indexOf('onWindowFocusChanged(boolean focused)'),java.indexOf('private String diagnostic'));
 assert.match(focus,/focused&&web!=null/);assert.match(focus,/hasWindowFocus\(\)/);assert.match(focus,/current\.getAlpha\(\)<1f\)startLoadingIndicator\(\)/);
 assert.match(java,/stopLoadingIndicator\(\);readyView\.setAlpha\(1f\)/);
 assert.match(java,/boot_pending/);assert.match(java,/45000/);
 assert.match(text('android/res/values/styles.xml'),/@drawable\/loading_window/);
 const window=text('android/res/drawable/loading_window.xml');
 assert.match(window,/android:gravity="center"/);
 const frames=text('android/res/drawable/loading_frames.xml');
 const paths=[...frames.matchAll(/@drawable\/(loading_frame_\d+)/g)].map(m=>m[1]);
 assert.equal(paths.length,12);
 const variants=paths.map(p=>text('android/res/drawable/'+p+'.xml'));
 assert(variants.every(v=>v.includes('android:viewportWidth="112"')));
 assert(new Set(variants).size>=10);
});

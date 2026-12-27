import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const text=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('R15 background animation on cold start and focused Retry; R12 startup order retained',()=>{
 const java=text('android/src/org/checkers/analyzer/MainActivity.java');
 const start=java.slice(java.indexOf('private void startWeb()'),java.indexOf('private AnimationDrawable findLoadingAnimation'));
 assert.match(start,/web = new WebView\(this\);[\s\S]*web\.setAlpha\(0f\);[\s\S]*setContentView\(web\);[\s\S]*configureWeb\(\);/);
 assert.match(start,/configureWeb\(\);\s*if\(hasWindowFocus\(\)\)postLoadingForFocusedWeb\(web\)/);
 assert(!/startLoadingIndicator|postOnAnimation|FrameLayout|LoadingView/.test(start));
 const focus=java.slice(java.indexOf('private void postLoadingForFocusedWeb'),java.indexOf('private String diagnostic'));
 assert.match(focus,/focused&&web!=null/);assert.match(focus,/web!=current\|\|recoveryShown\|\|!hasWindowFocus\(\)/);assert.match(focus,/current\.getAlpha\(\)<1f\)startLoadingIndicator\(\)/);
 assert.match(java,/loadingAnimation==animation&&animation\.isRunning\(\)\)return/);
 assert.match(java,/stopLoadingIndicator\(\);readyView\.setAlpha\(1f\)/);
 assert.match(java,/boot_pending/);assert.match(java,/45000/);
 assert.match(text('android/res/values/styles.xml'),/@drawable\/loading_window/);
 assert.match(text('android/res/drawable/loading_window.xml'),/android:gravity="center"/);
});
test('R15 loading pieces follow eight simultaneous mirrored steps, exchange places, loop without a jump',()=>{
 const frames=text('android/res/drawable/loading_frames.xml');
 assert.match(frames,/android:oneshot="false"/);
 const paths=[...frames.matchAll(/@drawable\/(loading_frame_\d+)" android:duration="(\d+)"/g)];
 assert.equal(paths.length,32);assert(paths.every(m=>Number(m[2])===80));
 const points=paths.map(m=>{
   const v=text('android/res/drawable/'+m[1]+'.xml');
   assert(v.includes('android:viewportWidth="112"'));
   const center=color=>{const a=v.match(new RegExp('android:fillColor="'+color+'" android:pathData="M([0-9.]+),([0-9.]+)'));assert(a);return [Number(a[1])+10,Number(a[2])];};
   const w=center('#f6ead0'),b=center('#221811');
   assert.deepEqual(b,[112-w[0],112-w[1]]);
   assert(Math.hypot(w[0]-b[0],w[1]-b[1])>=26);
   return {w,b};
 });
 const route=[[17,95],[43,69],[43,43],[69,43],[95,17],[69,43],[69,69],[43,69],[17,95]];
 for(let i=0;i<points.length;i++){
   const step=Math.floor(i/4),t=(i%4)/4;
   const wanted=route[step].map((v,j)=>v+(route[step+1][j]-v)*t);
   assert.deepEqual(points[i].w,wanted);
   const next=points[(i+1)%points.length];
   const dw=next.w.map((x,j)=>x-points[i].w[j]),db=next.b.map((x,j)=>x-points[i].b[j]);
   assert(Math.hypot(...dw)>0&&Math.hypot(...dw)<=26*Math.SQRT2/4+.001);
   assert(dw.every((d,j)=>d===-db[j]));
 }
 assert.deepEqual(points[16],{w:points[0].b,b:points[0].w});
});

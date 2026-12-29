import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('native research service is non-exported, survives task removal and posts local foreground progress',()=>{
 const manifest=read('android/AndroidManifest.xml'),service=read('android/src/org/checkers/analyzer/ResearchService.java'),activity=read('android/src/org/checkers/analyzer/MainActivity.java');
 assert.match(manifest,/android:name="org.checkers.analyzer.ResearchService" android:exported="false"/);
 assert.match(manifest,/android:stopWithTask="false" android:foregroundServiceType="specialUse"/);
 for(const p of ['FOREGROUND_SERVICE','FOREGROUND_SERVICE_SPECIAL_USE','POST_NOTIFICATIONS','WAKE_LOCK'])assert(manifest.includes('android.permission.'+p));
 assert(!manifest.includes('android.permission.INTERNET'));
 assert.match(service,/startForeground\(/);assert.match(service,/PARTIAL_WAKE_LOCK/);
 assert.match(service,/STOP_FOREGROUND_DETACH/);assert.match(service,/START_NOT_STICKY/);
 assert.match(service,/RENDERER_PRIORITY_IMPORTANT,false/);assert.match(service,/pauseHost/);
 assert(!activity.includes('pauseTimers('));assert.match(activity,/startResearch\(String json\)/);
 assert.match(read('android/prepare_assets.py'),/research-service.html/);
});

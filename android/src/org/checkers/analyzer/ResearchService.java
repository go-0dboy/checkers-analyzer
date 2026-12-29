package org.checkers.analyzer;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.util.AtomicFile;
import android.webkit.*;
import android.net.Uri;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

/**
 * User-started, offline analysis job. Owns a WebView and the existing JS
 * worker independently of the Activity. No Activity reference, network,
 * alarm or overlay. Finished progress survives reopening the UI.
 */
public final class ResearchService extends Service {
    static final String ACTION_START="org.checkers.analyzer.RESEARCH_START";
    static final String ACTION_PAUSE="org.checkers.analyzer.RESEARCH_PAUSE";
    private static final String CHANNEL="research-progress";
    private static final int NOTIFY=2401;
    private static final int LIMIT=4*1024*1024;
    private static final Object LOCK=new Object();
    private static volatile boolean active=false, pauseRequested=false;
    private static volatile ResearchService instance;
    private static volatile String snapshot="";
    private static volatile String request="";
    private final Handler main=new Handler(Looper.getMainLooper());
    private WebView host;
    private PowerManager.WakeLock wake;
    private String jobKey="";
    private boolean ending=false;
    private int rendererRetries=0,hostGeneration=0;
    private long lastSignal, lastNotification;
    private static File statusFile(Context c){return new File(c.getFilesDir(),"research-status.json");}
    private static boolean write(Context c,String text){
        AtomicFile f=new AtomicFile(statusFile(c));FileOutputStream out=null;
        try {out=f.startWrite();out.write(text.getBytes(StandardCharsets.UTF_8));f.finishWrite(out);return true;}
        catch(IOException e){if(out!=null)f.failWrite(out);return false;}
    }
    private static String read(Context c){
        try{byte[] b=new AtomicFile(statusFile(c)).readFully();return b.length>LIMIT?"":new String(b,StandardCharsets.UTF_8);}
        catch(IOException e){return "";}
    }
    /** Called from a trusted local Activity JS bridge; no Binder payload. */
    static boolean enqueue(Context c,String json){
        if(json==null||json.length()>LIMIT)return false;
        synchronized(LOCK){
            if(active||instance!=null)return false;
            try {
                JSONObject d=new JSONObject(json);
                String key=d.getString("key");
                long budget=d.getLong("budgetMs");
                JSONArray states=d.getJSONArray("states");
                if(!key.matches("research-session:[A-Za-z0-9-]+:[0-9a-f]{64}")||states.length()<1||states.length()>2048||
                    (budget!=300000&&budget!=900000&&budget!=1800000))return false;
                JSONObject s=new JSONObject();s.put("key",key);s.put("active",true);s.put("type","starting");
                snapshot=s.toString();
                // A durable marker makes a process-killed job visibly interrupted.
                if(!write(c,snapshot))return false;
                request=json;pauseRequested=false;active=true;
                try{c.startForegroundService(new Intent(c,ResearchService.class).setAction(ACTION_START));}
                catch(RuntimeException e){
                    active=false;request="";s.put("active",false);s.put("type","error");s.put("error","Не удалось запустить фоновую службу");
                    snapshot=s.toString();write(c,snapshot);return false;
                }
                return true;
            }catch(JSONException e){return false;}
        }
    }
    static String status(Context c){
        synchronized(LOCK){
            try{
                String raw=snapshot.isEmpty()?read(c):snapshot;
                JSONObject s=raw.isEmpty()?new JSONObject():new JSONObject(raw);
                if(!active&&s.optBoolean("active")){
                    s.put("active",false);s.put("type","interrupted");s.put("error","Исследование прервано системой. Можно продолжить с сохранённой точки.");
                }
                s.put("active",active);
                NotificationManager nm=c.getSystemService(NotificationManager.class);
                s.put("notifications",nm!=null&&nm.areNotificationsEnabled()&&(nm.getNotificationChannel(CHANNEL)==null||nm.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE));
                return s.toString();
            }catch(JSONException e){return "{}";}
        }
    }
    static void pauseJob(){
        synchronized(LOCK){if(!active)return;pauseRequested=true;ResearchService r=instance;if(r!=null)r.main.post(r::pauseHost);}
    }
    @Override public void onCreate(){super.onCreate();instance=this;}
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent!=null&&ACTION_PAUSE.equals(intent.getAction())){pauseJob();if(!active)stopSelf();return START_NOT_STICKY;}
        if(!active||request.isEmpty()){stopSelf();return START_NOT_STICKY;}
        if(host!=null)return START_NOT_STICKY;
        try{
            jobKey=new JSONObject(request).getString("key");
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Исследование шашек",NotificationManager.IMPORTANCE_LOW));
            Notification n=notification("Подготовка исследования",0,true);
            if(Build.VERSION.SDK_INT>=34)startForeground(NOTIFY,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTIFY,n);
            PowerManager pm=getSystemService(PowerManager.class);
            if(pm!=null){wake=pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Checkers:Research");wake.setReferenceCounted(false);wake.acquire(35L*60*1000);}
            createHost();
            main.postDelayed(watchdog,10000);
        }catch(Exception e){fail("Ошибка запуска фонового исследования: "+e.getClass().getSimpleName());}
        // Explicit OS stop is respected. After process death, resume from persisted JS checkpoint.
        return START_NOT_STICKY;
    }
    private Notification notification(String text,int percent,boolean running){
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b=new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.ic_popup_sync)
            .setContentTitle("Исследование партии").setContentText(text).setContentIntent(open)
            .setOnlyAlertOnce(true).setOngoing(running).setAutoCancel(!running);
        if(running){
            PendingIntent p=PendingIntent.getService(this,1,new Intent(this,ResearchService.class).setAction(ACTION_PAUSE),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            b.setProgress(100,percent,false).addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause,"Пауза",p).build());
        }
        return b.build();
    }
    private void createHost(){
        if(ending)return;
        lastSignal=SystemClock.elapsedRealtime();
        WebView v=new WebView(this);host=v;
        WebSettings s=v.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setJavaScriptCanOpenWindowsAutomatically(false);
        v.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
        v.addJavascriptInterface(new HostBridge(++hostGeneration),"ResearchHost");
        v.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
                Uri u=r.getUrl();String p=u.getPath();
                // Only packaged, local code and verified tablebase assets.
                if(p==null||!(p.equals("/research-service.html")||p.startsWith("/js/")||p.startsWith("/data/rd-tb-")))return MainActivity.denied(403,"Forbidden");
                return MainActivity.asset(ResearchService.this,u,r.getMethod());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return !MainActivity.local(r.getUrl())||!"/research-service.html".equals(r.getUrl().getPath());}
            @Override public boolean onRenderProcessGone(WebView w,RenderProcessGoneDetail d){
                if(w==host){destroyHost();if(!ending&&!pauseRequested&&rendererRetries++==0){try{JSONObject r=new JSONObject(request);r.put("resumeOnly",true);request=r.toString();createHost();}catch(Exception e){fail("Не удалось восстановить исследование");}}else fail("Процесс исследования остановлен. Можно продолжить.");}
                return true;
            }
            @Override public void onReceivedError(WebView w,WebResourceRequest r,WebResourceError e){if(w==host&&r.isForMainFrame())fail("Не удалось открыть фоновый исследовательский модуль");}
        });
        v.loadUrl("https://appassets.androidplatform.net/research-service.html");
    }
    private final Runnable watchdog=new Runnable(){public void run(){
        if(ending)return;
        if(SystemClock.elapsedRealtime()-lastSignal>90000){fail("Исследовательский модуль не отвечает. Можно продолжить.");return;}
        main.postDelayed(this,10000);
    }};
    private void pauseHost(){if(host!=null&&!ending)host.evaluateJavascript("window.pauseResearch && window.pauseResearch()",null);}
    private final class HostBridge {
        private final int generation;HostBridge(int g){generation=g;}
        @JavascriptInterface public String job(){return request;}
        @JavascriptInterface public boolean paused(){return pauseRequested;}
        @JavascriptInterface public void update(String json){if(json==null||json.length()>LIMIT)return;main.post(()->{if(generation==hostGeneration)receive(json);});}
    }
    private void receive(String json){
        if(ending)return;lastSignal=SystemClock.elapsedRealtime();
        try{
            JSONObject d=new JSONObject(json);String type=d.optString("type");
            if(!type.equals("progress")&&!type.equals("done")&&!type.equals("error"))return;
            d.put("key",jobKey);d.put("active",type.equals("progress"));
            synchronized(LOCK){snapshot=d.toString();}
            if(type.equals("error")){finish(d.optString("error","Ошибка исследования"),false);return;}
            JSONArray rows=d.optJSONArray("rows");int total=rows==null?0:rows.length(),known=0;
            if(rows!=null)for(int i=0;i<rows.length();i++){JSONArray b=rows.getJSONObject(i).optJSONArray("bounds");if(b!=null&&b.length()==2&&b.optInt(0,-2)==b.optInt(1,2))known++;}
            long origin=d.optLong("originElapsed",0);
            long elapsed=Math.max(0,d.optLong("elapsed",0)-origin),target=Math.max(1,d.optLong("target",1)-origin);
            int percent=(int)Math.max(0,Math.min(100,100*elapsed/target));
            String text=percent+"% · исследование · "+(elapsed/60000)+":"+String.format(java.util.Locale.ROOT,"%02d",(elapsed/1000)%60);
            if(type.equals("done")){finish(d.optBoolean("paused")?"Пауза. "+text:d.optBoolean("blocked")?"Лимит памяти. "+text:"Завершено · новых вариантов: "+(d.optJSONArray("discoveries")==null?0:d.optJSONArray("discoveries").length()),true);return;}
            if(SystemClock.elapsedRealtime()-lastNotification>=4000){getSystemService(NotificationManager.class).notify(NOTIFY,notification(text,percent,true));lastNotification=SystemClock.elapsedRealtime();}
        }catch(JSONException e){fail("Неверный ответ исследовательского модуля");}
    }
    private void fail(String reason){
        try{JSONObject s=new JSONObject(snapshot.isEmpty()?"{}":snapshot);s.put("key",jobKey);s.put("active",false);s.put("type","error");s.put("error",reason);snapshot=s.toString();}catch(JSONException ignored){}
        finish(reason,false);
    }
    private void finish(String message,boolean ok){
        if(ending)return;ending=true;
        synchronized(LOCK){active=false;request="";pauseRequested=false;write(this,snapshot);}
        main.removeCallbacks(watchdog);destroyHost();releaseWake();
        try{stopForeground(STOP_FOREGROUND_DETACH);getSystemService(NotificationManager.class).notify(NOTIFY,notification(message,0,false));}catch(RuntimeException ignored){}
        stopSelf();
    }
    private void destroyHost(){hostGeneration++;WebView old=host;host=null;if(old!=null){try{old.removeJavascriptInterface("ResearchHost");old.destroy();}catch(RuntimeException ignored){}}}
    private void releaseWake(){if(wake!=null){try{if(wake.isHeld())wake.release();}catch(RuntimeException ignored){}wake=null;}}
    @Override public void onDestroy(){
        boolean unexpected=!ending;ending=true;main.removeCallbacksAndMessages(null);destroyHost();releaseWake();
        synchronized(LOCK){if(instance==this){instance=null;if(unexpected){active=false;request="";pauseRequested=false;snapshot="";}}}
        super.onDestroy();
    }
}

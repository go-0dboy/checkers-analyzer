package org.checkers.analyzer;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.SystemClock;
import android.widget.FrameLayout;
import android.view.ViewGroup;
import android.util.Log;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Button;
import android.view.WindowManager;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.Window;
import android.view.View;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceError;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

/** Packaged local assets under a secure synthetic origin. No sockets or server. */
public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private static final int OPEN = 101, SAVE = 102;
    private static final long EXPORT_LIMIT = 256L * 1024 * 1024;
    private WebView web;
    private FrameLayout bootHost;
    private LoadingView loadingView;
    private ValueCallback<Uri[]> fileCallback;
    private final NativeFiles files = new NativeFiles();
    private SharedPreferences startup;
    private boolean pageReady, fullScreen, recoveryShown;
    private String bootStage = "activity";
    private static final String TAG = "CheckersAnalyzer";


    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        startup = getSharedPreferences("launch_recovery", MODE_PRIVATE);
        fullScreen = !startup.getBoolean("boot_pending", false);
        // Never change system insets before the content view is attached.
        startWeb();
    }

    private void stage(String value) {
        bootStage = value;
        if (startup != null) startup.edit().putString("stage", value).apply();
        Log.i(TAG, value);
    }

    private void startWeb() {
        recoveryShown=false;pageReady=false;
        startup.edit().putBoolean("boot_pending",true).putString("stage","loading-view").commit();
        final FrameLayout host=new FrameLayout(this);
        final LoadingView splash=new LoadingView(this);
        bootHost=host;loadingView=splash;
        host.addView(splash,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(host);
        // Draw the native loading view before creating WebView, which can
        // take several seconds to initialize on an older device.
        host.postOnAnimation(()->host.post(()->{
            if(bootHost!=host||recoveryShown||isFinishing()||isDestroyed())return;
            try{
                stage("webview-init");
                web=new WebView(this);
                web.setBackgroundColor(splash.background);
                web.setAlpha(0f);
                host.addView(web,0,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
                configureWeb();
            }catch(RuntimeException|LinkageError failure){
                Log.e(TAG,"WebView initialization failed",failure);
                showRecovery("Не удалось открыть WebView",failure.toString());
            }
        }));
    }

    private int savedColor(String key,int fallback){
        try{return Color.parseColor(startup.getString(key,""));}catch(IllegalArgumentException e){return fallback;}
    }
    private static int blend(int a,int b,float t){
        return Color.rgb(Math.round(Color.red(a)*(1-t)+Color.red(b)*t),
            Math.round(Color.green(a)*(1-t)+Color.green(b)*t),Math.round(Color.blue(a)*(1-t)+Color.blue(b)*t));
    }

    /** Native indeterminate loader: 4×4 board with two alternating discs.
     * No bitmap allocation, network, WebView dependency or artificial progress. */
    final class LoadingView extends View {
        final int background,accent;
        final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        final long born=SystemClock.uptimeMillis();
        LoadingView(Context context){
            super(context);
            background=savedColor("loader_bg",Color.rgb(23,16,9));
            accent=savedColor("loader_accent",Color.rgb(245,199,101));
            setContentDescription("Загрузка шашечного анализатора");
            setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        }
        private void disc(Canvas c,float x,float y,float r,int color,int rim){
            paint.setStyle(Paint.Style.FILL);paint.setColor(color);c.drawCircle(x,y,r,paint);
            paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(Math.max(1f,r*.12f));paint.setColor(rim);c.drawCircle(x,y,r*.72f,paint);
            paint.setStyle(Paint.Style.FILL);
        }
        @Override protected void onDraw(Canvas c){
            super.onDraw(c);c.drawColor(background);
            float density=getResources().getDisplayMetrics().density;
            float size=Math.min(112*density,Math.min(getWidth(),getHeight())*.4f),cell=size/4f;
            float x=(getWidth()-size)/2f,y=(getHeight()-size)/2f-12*density;
            paint.setStyle(Paint.Style.FILL);paint.setColor(blend(background,accent,.55f));
            c.drawRoundRect(new RectF(x-5*density,y-5*density,x+size+5*density,y+size+5*density),9*density,9*density,paint);
            int light=blend(accent,Color.WHITE,.6f),dark=blend(background,accent,.32f);
            for(int row=0;row<4;row++)for(int col=0;col<4;col++){
                paint.setColor((row+col)%2==0?light:dark);
                c.drawRect(x+col*cell,y+row*cell,x+(col+1)*cell,y+(row+1)*cell,paint);
            }
            float elapsed=(SystemClock.uptimeMillis()-born)%2600/650f;
            int phase=(int)elapsed;float t=elapsed-phase;t=t*t*(3-2*t);
            float w=phase==0?t:phase==1?1:phase==2?1-t:0;
            float b=phase==0?0:phase==1?t:phase==2?1:1-t;
            disc(c,x+(.5f+w)*cell,y+(3.5f-w)*cell,cell*.35f,Color.rgb(247,239,215),blend(accent,background,.35f));
            disc(c,x+(3.5f-b)*cell,y+(.5f+b)*cell,cell*.35f,blend(background,Color.BLACK,.45f),blend(accent,Color.WHITE,.2f));
            paint.setColor(accent);paint.setTextAlign(Paint.Align.CENTER);paint.setTextSize(14*density);
            c.drawText("Загрузка анализатора…",getWidth()/2f,y+size+34*density,paint);
            if(isShown()&&isAttachedToWindow())postInvalidateDelayed(32);
        }
    }
    private void finishLoading(WebView readyView){
        if(web!=readyView||recoveryShown||isFinishing()||isDestroyed())return;
        readyView.setAlpha(1f);
        if(loadingView!=null&&bootHost!=null)bootHost.removeView(loadingView);
        loadingView=null;
    }

    private void configureWeb() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        // content: handles returned by the user's file picker are needed.
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.addJavascriptInterface(files, "CheckersAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return asset(r.getUrl(), r.getMethod());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                return !local(u) || !"/index.html".equals(u.getPath());
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                Log.e(TAG, "Renderer exited; crash=" + detail.didCrash());
                if (v == web) showRecovery("Процесс WebView остановлен", "rendererGone, crash=" + detail.didCrash() +
                    ", priority=" + detail.rendererPriorityAtExit());
                else { try { v.destroy(); } catch (RuntimeException ignored) {} }
                // Android otherwise terminates the entire Activity process.
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame() && v == web)
                    showRecovery("Не удалось загрузить приложение", "WebView error " + error.getErrorCode() + ": " + error.getDescription());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    // Some providers do not identify PDN/JSTB2 by MIME. Show all files.
                    i.setType("*/*");
                    startActivityForResult(i, OPEN);
                } catch (Exception e) { fileCallback = null; cb.onReceiveValue(null); }
                return true;
            }
        });
        stage("loading-local-page");
        final WebView launching = web;
        web.loadUrl(START);
        web.postDelayed(() -> {
            if (web == launching && !pageReady && !recoveryShown)
                showRecovery("Интерфейс не завершил запуск", "startup timeout at " + bootStage);
        }, 45000);
    }

    /** Expand the actual application window, not just hide icons in reserved bars. */
    private void applySystemBars() {
        if (!pageReady || web == null || recoveryShown) return;
        try {
            Window window=getWindow();
            if(Build.VERSION.SDK_INT>=28){
                WindowManager.LayoutParams lp=window.getAttributes();
                lp.layoutInDisplayCutoutMode=WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            if(Build.VERSION.SDK_INT>=29){window.setStatusBarContrastEnforced(false);window.setNavigationBarContrastEnforced(false);}
            if(Build.VERSION.SDK_INT>=30){
                window.setDecorFitsSystemWindows(false);
                WindowInsetsController controller=window.getInsetsController();
                if(controller!=null){
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    controller.hide(WindowInsets.Type.systemBars());
                }else legacyImmersive(window);
            }else legacyImmersive(window);
            window.getDecorView().requestApplyInsets();
        } catch (RuntimeException | LinkageError failure) {
            fullScreen = false; startup.edit().putBoolean("fullscreen", false).apply();
            Log.w(TAG, "Fullscreen unavailable", failure);
        }
    }

    private void legacyImmersive(Window window) {
        window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && pageReady && web != null) web.post(this::applySystemBars);
    }

    private String diagnostic(String description) {
        String provider = "unknown";
        try {
            android.content.pm.PackageInfo info = WebView.getCurrentWebViewPackage();
            if (info != null) provider = info.packageName + " " + info.versionName;
        } catch (RuntimeException | LinkageError ignored) {}
        return "R11 / Android API " + Build.VERSION.SDK_INT + " / " + provider +
            "\nЭтап: " + bootStage + "\n" + description;
    }

    private void releaseWeb() {
        if (fileCallback != null) { try { fileCallback.onReceiveValue(null); } catch (RuntimeException ignored) {} fileCallback = null; }
        files.abort();
        if(loadingView!=null&&bootHost!=null)bootHost.removeView(loadingView);
        loadingView=null;bootHost=null;
        WebView old=web; web=null;
        if (old != null) {
            try { if (old.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup)old.getParent()).removeView(old); } catch (RuntimeException ignored) {}
            try { old.removeJavascriptInterface("CheckersAndroid"); } catch (RuntimeException ignored) {}
            try { old.destroy(); } catch (RuntimeException ignored) {}
        }
    }

    private void showRecovery(String title,String description) {
        if (recoveryShown || isFinishing() || isDestroyed()) return;
        recoveryShown=true; pageReady=false; fullScreen=false;
        String log=diagnostic(description);
        startup.edit().putBoolean("boot_pending",false).putBoolean("fullscreen",false)
            .putString("last_error",log).commit();
        releaseWeb();
        try { Window window=getWindow();if(Build.VERSION.SDK_INT>=30){window.setDecorFitsSystemWindows(true);WindowInsetsController c=window.getInsetsController();if(c!=null)c.show(WindowInsets.Type.systemBars());}window.getDecorView().setSystemUiVisibility(0); } catch (RuntimeException ignored) {}
        LinearLayout layout=new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);layout.setPadding(pad,pad,pad,pad);
        layout.setBackgroundColor(Color.rgb(35,24,16));
        TextView heading=new TextView(this);heading.setText(title);heading.setTextColor(Color.rgb(245,199,101));heading.setTextSize(20);
        layout.addView(heading);
        TextView body=new TextView(this);body.setText("Данные партий не удалены. Можно повторить запуск.\n\n"+log);body.setTextColor(Color.rgb(242,231,211));body.setTextSize(14);
        layout.addView(body);
        Button retry=new Button(this);retry.setText("Повторить запуск");retry.setOnClickListener(v->startWeb());layout.addView(retry);
        Button copy=new Button(this);copy.setText("Скопировать диагностику");
        copy.setOnClickListener(v->{ClipboardManager cm=(ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
            if(cm!=null)cm.setPrimaryClip(ClipData.newPlainText("Checkers Analyzer",log));});
        layout.addView(copy);
        setContentView(layout);
    }

    private static boolean local(Uri u) {
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost()) &&
            u.getPort() == -1 && u.getUserInfo() == null;
    }
    private static WebResourceResponse denied(int code, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason,
            Collections.emptyMap(), new ByteArrayInputStream(reason.getBytes(StandardCharsets.UTF_8)));
    }
    private WebResourceResponse asset(Uri uri, String method) {
        // A WebView may use content URIs for selected file inputs internally.
        if (!local(uri) || !"GET".equals(method)) return denied(403, "Forbidden");
        String path = uri.getPath();
        if (path == null || !path.matches("/[A-Za-z0-9._/-]+") || path.contains("..") || path.contains("//"))
            return denied(404, "Not Found");
        String mime = "application/octet-stream";
        if (path.endsWith(".html")) mime = "text/html";
        else if (path.endsWith(".js")) mime = "text/javascript";
        else if (path.endsWith(".css")) mime = "text/css";
        else if (path.endsWith(".json")) mime = "application/json";
        else if (path.endsWith(".png")) mime = "image/png";
        else if (path.endsWith(".svg")) mime = "image/svg+xml";
        else if (path.endsWith(".gz")) mime = "application/gzip";
        try {
            InputStream stream = getAssets().open("web" + path, android.content.res.AssetManager.ACCESS_STREAMING);
            Map<String,String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
            return new WebResourceResponse(mime, mime.startsWith("text/") || mime.endsWith("json") ? "UTF-8" : null,
                200, "OK", headers, stream);
        } catch (IOException e) { return denied(404, "Not Found"); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == OPEN && fileCallback != null) {
            ValueCallback<Uri[]> cb = fileCallback; fileCallback = null;
            cb.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null && "content".equals(data.getData().getScheme()) ?
                new Uri[]{data.getData()} : null);
        } else if (request == SAVE) {
            final Uri target = result == RESULT_OK && data != null ? data.getData() : null;
            files.complete(target);
        }
    }
    @Override public void onBackPressed() {
        // No web navigation outside the start page. Android back dismisses the IME first.
        super.onBackPressed();
    }
    @Override protected void onDestroy() {
        releaseWeb();
        super.onDestroy();
    }

    /** Writes only to a cache file until user selects a destination through SAF. */
    final class NativeFiles {
        private File temp;
        private OutputStream out;
        private long count;
        private String filename, mime;
        private boolean pending;

        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {
                if (web == null || recoveryShown) return;
                pageReady=true;fullScreen=true;stage("ready");
                startup.edit().putBoolean("boot_pending",false).putBoolean("fullscreen",fullScreen).apply();
                final WebView readyView=web;
                web.post(()->{
                    applySystemBars();
                    // Keep the loader on top, but let the real WebView render
                    // underneath it so providers can complete visual callbacks.
                    readyView.setAlpha(1f);
                    readyView.postOnAnimation(()->{
                        if(web!=readyView||recoveryShown)return;
                        try{
                            readyView.postVisualStateCallback(1L,new WebView.VisualStateCallback(){
                                @Override public void onComplete(long id){finishLoading(readyView);}
                            });
                        }catch(RuntimeException|LinkageError failure){
                            Log.w(TAG,"Visual-state callback unavailable",failure);
                            readyView.postOnAnimation(()->finishLoading(readyView));
                        }
                        // A provider may skip the visual callback. JS already
                        // signalled a complete layout, so never wait indefinitely.
                        readyView.postDelayed(()->finishLoading(readyView),700);
                    });
                });
            });
        }
        @JavascriptInterface public void rememberAppearance(String background,String accent){
            if(background==null||accent==null||!background.matches("#[0-9a-fA-F]{6}")||!accent.matches("#[0-9a-fA-F]{6}"))return;
            startup.edit().putString("loader_bg",background).putString("loader_accent",accent).apply();
        }
        @JavascriptInterface public void startupError(String message) {
            final String brief=message==null?"unknown JavaScript error":message.substring(0,Math.min(400,message.length()));
            runOnUiThread(()->{if(!pageReady)showRecovery("Ошибка запуска интерфейса",brief);});
        }
        @JavascriptInterface public boolean copy(String value) {
            if (value == null || value.length() > 1024 * 1024) return false;
            ClipboardManager clips = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            clips.setPrimaryClip(ClipData.newPlainText("Шашки", value)); return true;
        }
        @JavascriptInterface public String paste() {
            ClipboardManager clips = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData data = clips.getPrimaryClip();
            if (data == null || data.getItemCount() == 0) return "";
            CharSequence value = data.getItemAt(0).getText();
            return value == null ? "" : value.toString();
        }
        @JavascriptInterface public synchronized boolean begin(String name, String type) {
            if (pending || out != null || name == null || name.length() > 180 || name.contains("/") ||
                name.contains("\\") || name.indexOf(0) >= 0 || ".".equals(name) || "..".equals(name)) return false;
            try {
                temp = File.createTempFile("export-", ".tmp", getCacheDir());
                out = new BufferedOutputStream(new FileOutputStream(temp));
                count = 0; filename = name;
                mime = type != null && type.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+") ? type : "application/octet-stream";
                return true;
            } catch (IOException e) { abort(); return false; }
        }
        @JavascriptInterface public synchronized boolean append(String encoded) {
            if (out == null || encoded == null || encoded.length() > 262144) return false;
            try {
                byte[] b = Base64.decode(encoded, Base64.NO_WRAP);
                if (count + b.length > EXPORT_LIMIT) { abort(); return false; }
                out.write(b); count += b.length; return true;
            } catch (Exception e) { abort(); return false; }
        }
        @JavascriptInterface public synchronized boolean finish() {
            if (out == null || pending) return false;
            try { out.close(); out = null; pending = true; }
            catch (IOException e) { abort(); return false; }
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(mime); i.putExtra(Intent.EXTRA_TITLE, filename);
                    startActivityForResult(i, SAVE);
                } catch (Exception e) { complete(null); }
            });
            return true;
        }
        @JavascriptInterface public synchronized void abort() {
            if (pending) return;
            try { if (out != null) out.close(); } catch (IOException ignored) {}
            out = null;
            if (temp != null) temp.delete();
            temp = null;
        }
        void complete(Uri target) {
            final File source;
            synchronized (this) { source = temp; }
            new Thread(() -> {
                String result = target == null ? "cancel" : "saved";
                if (target != null) {
                    try (InputStream input = new FileInputStream(source);
                         OutputStream output = getContentResolver().openOutputStream(target, "w")) {
                        if (output == null) throw new IOException("No output");
                        byte[] b = new byte[65536];
                        int n; while ((n = input.read(b)) != -1) output.write(b, 0, n);
                    } catch (Exception e) { result = "error"; }
                }
                synchronized (this) { pending = false; abort(); }
                final String reply = result;
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript(
                    "window.__checkersSaveFinished && window.__checkersSaveFinished(" + JSONObject.quote(reply) + ")", null); });
            }, "save-file").start();
        }
    }
}

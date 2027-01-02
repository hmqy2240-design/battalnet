package com.battalnet.manager;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.*;
import android.util.Base64;
import android.view.Display;
import android.view.WindowManager;
import android.webkit.*;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import android.graphics.Color;
import org.json.JSONObject;
import com.google.firebase.messaging.FirebaseMessaging;

public class MainActivity extends Activity {
    private static final String HOME="https://hmqy2240-design.github.io/battalnet/";
    private static final String CHANNEL="battal_net_alerts_v2";
    private WebView webView;
    private boolean asked=false;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(9,9,9));
        getWindow().setNavigationBarColor(Color.BLACK);
        applyBestSupportedRefreshRate();
        createChannel();
        askPermission();
        webView=new WebView(this);
        webView.setBackgroundColor(Color.rgb(8,9,9));
        if (Build.VERSION.SDK_INT >= 26) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);
        }
        setContentView(webView);
        webView.addJavascriptInterface(new NativeAlerts(this),"AndroidNotifications");
        webView.addJavascriptInterface(new NativeShare(this),"AndroidShare");
        WebSettings s=webView.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // Always fetch the current GitHub Pages HTML and enforce Western digits in the native APK WebView.
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSupportZoom(false); s.setBuiltInZoomControls(false); s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView,false);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                Uri u=r.getUrl();
                String scheme=u.getScheme()==null?"":u.getScheme().toLowerCase();
                if("tel".equals(scheme)){
                    try{startActivity(new Intent(Intent.ACTION_DIAL,u));}
                    catch(Exception e){android.widget.Toast.makeText(MainActivity.this,"تعذّر فتح تطبيق الاتصال",android.widget.Toast.LENGTH_LONG).show();}
                    return true;
                }
                if("https".equalsIgnoreCase(scheme) &&
                   "hmqy2240-design.github.io".equalsIgnoreCase(u.getHost())) return false;
                if("https".equalsIgnoreCase(scheme)){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception ignored){}
                }
                return true;
            }
            @Override public void onPageFinished(WebView v,String url){
                super.onPageFinished(v,url);
                v.evaluateJavascript("(function(){var cv=function(s){return String(s).replace(/[٠-٩۰-۹]/g,function(c){var n=c.charCodeAt(0);return String.fromCharCode(n-(n>=0x6f0?0x6f0:0x660)+0x30);});};var fix=function(root){if(!root)return;var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),n,a=[];while(w.nextNode())a.push(w.currentNode);a.forEach(function(x){x.nodeValue=cv(x.nodeValue);});if(root.nodeType===1){['placeholder','title','aria-label','value'].forEach(function(k){if(root.hasAttribute(k))root.setAttribute(k,cv(root.getAttribute(k)));});if(root.matches('input,textarea'))root.value=cv(root.value);if(root.querySelectorAll)root.querySelectorAll('input,textarea,[placeholder],[title],[aria-label]').forEach(function(e){['placeholder','title','aria-label','value'].forEach(function(k){if(e.hasAttribute(k))e.setAttribute(k,cv(e.getAttribute(k)));});if(e.matches('input,textarea'))e.value=cv(e.value);});}};fix(document.body);new MutationObserver(function(rs){rs.forEach(function(r){if(r.type==='characterData')r.target.nodeValue=cv(r.target.nodeValue);else r.addedNodes.forEach(function(n){if(n.nodeType===1||n.nodeType===3)fix(n);});});}).observe(document.body,{subtree:true,childList:true,characterData:true});})();", null);
                FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
                    String quoted = JSONObject.quote(token);
                    v.evaluateJavascript("if(window.BattalNetSetFcmToken){window.BattalNetSetFcmToken("+quoted+");}", null);
                });
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                // Recover if Android WebView's renderer exits and leaves a black surface.
                if (v == webView) {
                    webView = null;
                    try { v.destroy(); } catch (Exception ignored) {}
                    recreate();
                    return true;
                }
                return false;
            }
            @Override public void onReceivedSslError(WebView v,SslErrorHandler h,android.net.http.SslError e){h.cancel();}
        });
        if(state!=null) webView.restoreState(state); else webView.loadUrl(HOME);
    }

    // Select the fastest display mode the phone actually supports. A 60Hz phone
    // remains at 60Hz; 90/120Hz devices can use their higher supported mode.
    private void applyBestSupportedRefreshRate() {
        try {
            Display display = getWindowManager().getDefaultDisplay();
            if (Build.VERSION.SDK_INT >= 23) {
                Display.Mode best = null;
                for (Display.Mode mode : display.getSupportedModes()) {
                    if (best == null || mode.getRefreshRate() > best.getRefreshRate()) best = mode;
                }
                WindowManager.LayoutParams params = getWindow().getAttributes();
                if (best != null) {
                    params.preferredDisplayModeId = best.getModeId();
                    params.preferredRefreshRate = best.getRefreshRate();
                } else {
                    params.preferredRefreshRate = display.getRefreshRate();
                }
                getWindow().setAttributes(params);
            }
        } catch (Exception ignored) {}
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyBestSupportedRefreshRate();
    }

    private void createChannel(){
        if(Build.VERSION.SDK_INT>=26){
            NotificationChannel c=new NotificationChannel(CHANNEL,"تنبيهات بطال نت",NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("تنبيهات الشكاوى الجديدة داخل نظام بطال نت");
            c.enableVibration(true);
            c.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            getSystemService(NotificationManager.class).createNotificationChannel(c);
        }
    }
    private void askPermission(){
        if(Build.VERSION.SDK_INT>=33&&!asked&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            asked=true; requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},701);
        }
    }

    private static class NativeShare {
        final MainActivity a;
        NativeShare(MainActivity activity){ this.a=activity; }
        @JavascriptInterface public boolean shareImage(String base64, String filename, String title, String text) {
            try {
                if (base64 == null || base64.isEmpty()) return false;
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length == 0 || bytes.length > 15 * 1024 * 1024) return false;
                File dir = new File(a.getCacheDir(), "shared");
                if (!dir.exists() && !dir.mkdirs()) return false;
                String safeName = (filename == null ? "battal-image.png" : filename).replaceAll("[^A-Za-z0-9._-]", "_");
                if (!safeName.toLowerCase().endsWith(".png")) safeName += ".png";
                File file = new File(dir, safeName);
                try (FileOutputStream stream = new FileOutputStream(file)) { stream.write(bytes); stream.flush(); }
                Uri uri = FileProvider.getUriForFile(a, a.getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("image/png");
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_SUBJECT, title == null ? "BATTAL NET" : title);
                send.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                a.runOnUiThread(() -> {
                    try { a.startActivity(Intent.createChooser(send, "مشاركة صورة BATTAL NET")); }
                    catch (Exception e) { android.widget.Toast.makeText(a, "تعذرت فتح قائمة المشاركة", android.widget.Toast.LENGTH_LONG).show(); }
                });
                return true;
            } catch (Exception e) {
                android.util.Log.e("BATTAL_NET_SHARE", "Image share failed", e);
                return false;
            }
        }
    }

    private static class NativeAlerts{
        final MainActivity a; NativeAlerts(MainActivity a){this.a=a;}
        @JavascriptInterface public void show(String title,String body,String tag){
            a.runOnUiThread(()->{
                if(Build.VERSION.SDK_INT>=33&&a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
                Intent i=new Intent(a,MainActivity.class);
                PendingIntent pi=PendingIntent.getActivity(a,0,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(a,CHANNEL):new Notification.Builder(a);
                Notification n=b.setSmallIcon(R.drawable.ic_battal).setContentTitle(title).setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body)).setContentIntent(pi).setAutoCancel(true)
                    .setPriority(Notification.PRIORITY_HIGH)
                    .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)).build();
                ((NotificationManager)a.getSystemService(NOTIFICATION_SERVICE)).notify(tag==null?1:tag.hashCode(),n);
            });
        }
    }
    @Override protected void onSaveInstanceState(Bundle b){if(webView!=null)webView.saveState(b);super.onSaveInstanceState(b);}
    @Override public void onBackPressed(){if(webView!=null&&webView.canGoBack())webView.goBack();else super.onBackPressed();}
    @Override protected void onPause(){if(webView!=null)webView.onPause();super.onPause();}
    @Override protected void onResume(){super.onResume();if(webView!=null)webView.onResume();}
    @Override protected void onDestroy(){if(webView!=null){webView.stopLoading();webView.destroy();webView=null;}super.onDestroy();}
}
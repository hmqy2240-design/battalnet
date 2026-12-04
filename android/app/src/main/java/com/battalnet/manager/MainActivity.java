package com.battalnet.manager;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import android.graphics.Color;
import org.json.JSONObject;
import com.google.firebase.messaging.FirebaseMessaging;

public class MainActivity extends Activity {
    private static final String HOME="https://hmqy2240-design.github.io/battalnet/";
    private static final String CHANNEL="battal_net_alerts";
    private WebView webView;
    private boolean asked=false;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(9,9,9));
        getWindow().setNavigationBarColor(Color.BLACK);
        // Prefer the highest refresh rate supported by the device display.
        if (Build.VERSION.SDK_INT >= 23) {
            try {
                android.view.Display display = getWindowManager().getDefaultDisplay();
                android.view.Display.Mode[] modes = display.getSupportedModes();
                float bestRate = display.getRefreshRate();
                for (android.view.Display.Mode mode : modes) {
                    if (mode.getRefreshRate() > bestRate) bestRate = mode.getRefreshRate();
                }
                android.view.WindowManager.LayoutParams params = getWindow().getAttributes();
                params.preferredRefreshRate = bestRate;
                getWindow().setAttributes(params);
            } catch (Exception ignored) {}
        }
        createChannel();
        webView=new WebView(this);
        if (Build.VERSION.SDK_INT >= 26) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);
        }
        setContentView(webView);
        webView.addJavascriptInterface(new NativeAlerts(this),"AndroidNotifications");
        WebSettings s=webView.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false); s.setBuiltInZoomControls(false); s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView,false);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                Uri u=r.getUrl();
                if("https".equalsIgnoreCase(u.getScheme()) &&
                   "hmqy2240-design.github.io".equalsIgnoreCase(u.getHost())) return false;
                if("https".equalsIgnoreCase(u.getScheme())){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception ignored){}
                }
                return true;
            }
            @Override public void onPageFinished(WebView v,String url){
                super.onPageFinished(v,url);
                v.evaluateJavascript("(function(){if(window.__bnHook)return;" +
                  "if(typeof window.notifyNewComplaint==='function'){var old=window.notifyNewComplaint;" +
                  "window.notifyNewComplaint=function(r){old(r);try{AndroidNotifications.show(" +
                  "'شكوى جديدة · BATTAL NET','طلب '+(r.request_code||'')+' من '+(r.subscriber_name||'مشترك')+' — '+(r.request_type||'شكوى')," +
                  "'complaint-'+(r.id||Date.now()));}catch(e){}};window.__bnHook=true;}})();",null);
                askPermission();
                FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
                    String quoted = JSONObject.quote(token);
                    v.evaluateJavascript("if(window.BattalNetSetFcmToken){window.BattalNetSetFcmToken("+quoted+");}", null);
                });
            }
            @Override public void onReceivedSslError(WebView v,SslErrorHandler h,android.net.http.SslError e){h.cancel();}
        });
        if(state!=null) webView.restoreState(state); else webView.loadUrl(HOME);
    }
    private void createChannel(){
        if(Build.VERSION.SDK_INT>=26){
            NotificationChannel c=new NotificationChannel(CHANNEL,"تنبيهات بطال نت",NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("تنبيهات الشكاوى الجديدة داخل نظام بطال نت");
            c.enableVibration(true);
            getSystemService(NotificationManager.class).createNotificationChannel(c);
        }
    }
    private void askPermission(){
        if(Build.VERSION.SDK_INT>=33&&!asked&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            asked=true; requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},701);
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
                    .setPriority(Notification.PRIORITY_HIGH).build();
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
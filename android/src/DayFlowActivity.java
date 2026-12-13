package com.dayflow.android;

import android.Manifest;
import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public final class DayFlowActivity extends Activity {
    private static final String BASE = "https://dayflow.local/";
    private static final int IMPORT = 10, EXPORT = 11, NOTIFICATIONS = 12;
    private WebView web;
    private String backup;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) backup = saved.getString("backup");
        getWindow().setStatusBarColor(Color.rgb(248, 248, 243));
        getWindow().setNavigationBarColor(Color.rgb(248, 248, 243));
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(248, 248, 243));
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, insets.getInsets(WindowInsets.Type.ime()).bottom));
                return insets;
            });
        }
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || !localPage(request.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme()) && "dayflow.local".equals(uri.getHost()) && uri.getPort() == -1) {
                    String path = uri.getPath();
                    if ("/".equals(path)) path = "/index.html";
                    if (path != null && path.matches("/(index\\.html|icon-(180|192|512)\\.png|font-[a-z-]+\\.woff2)")) {
                        try {
                            String type = path.endsWith(".png") ? "image/png" : path.endsWith(".woff2") ? "font/woff2" : "text/html";
                            return new WebResourceResponse(type, path.endsWith(".html") ? "UTF-8" : null, getAssets().open(path.substring(1)));
                        } catch (IOException ignored) { }
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    android.util.Log.w("DayFlow", "Web screen error at line " + message.lineNumber());
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidDayFlow");
        if (saved == null || web.restoreState(saved) == null) web.loadUrl(BASE + "#" + view(getIntent()));
    }

    private static boolean localPage(Uri uri) {
        return "https".equals(uri.getScheme()) && "dayflow.local".equals(uri.getHost())
            && uri.getPort() == -1 && ("/".equals(uri.getPath()) || "/index.html".equals(uri.getPath()));
    }
    private static String view(Intent intent) {
        return "focus".equals(intent.getStringExtra("view")) ? "focus" : "today";
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.hasExtra("view")) web.evaluateJavascript("location.hash='" + view(intent) + "'", null);
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
        if (backup != null && backup.length() < 100000) state.putString("backup", backup);
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) refresh();
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == NOTIFICATIONS) refresh();
    }
    private void refresh() {
        Reminders.arm(this);
        web.evaluateJavascript("if(window.dayflowAndroidRefresh)window.dayflowAndroidRefresh()", null);
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (request == IMPORT && uri != null) {
            new Thread(() -> {
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    if (in == null) throw new IOException();
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    byte[] buffer = new byte[8192];
                    for (int n; (n = in.read(buffer)) != -1;) {
                        if (bytes.size() + n > 10 * 1024 * 1024) throw new IOException();
                        bytes.write(buffer, 0, n);
                    }
                    String json = JSONObject.quote(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
                    runOnUiThread(() -> web.evaluateJavascript("window.dayflowAndroidImport(" + json + ")", null));
                } catch (IOException | SecurityException error) {
                    runOnUiThread(() -> Toast.makeText(this, "Could not read this DayFlow backup", Toast.LENGTH_LONG).show());
                }
            }).start();
        }
        if (request == EXPORT) {
            String contents = backup;
            backup = null;
            if (uri == null || contents == null) return;
            new Thread(() -> {
                boolean saved = false;
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out != null) { out.write(contents.getBytes(StandardCharsets.UTF_8)); saved = true; }
                } catch (IOException | SecurityException ignored) { }
                final boolean ok = saved;
                runOnUiThread(() -> Toast.makeText(this, ok ? "DayFlow backup saved" : "Could not save the backup", Toast.LENGTH_LONG).show());
            }).start();
        }
    }

    private final class Bridge {
        @JavascriptInterface public void saveSchedule(String json) { Reminders.save(DayFlowActivity.this, json); }
        @JavascriptInterface public boolean notificationsAllowed() {
            return getSystemService(NotificationManager.class).areNotificationsEnabled();
        }
        @JavascriptInterface public boolean exactAlarmsAllowed() { return Reminders.exact(DayFlowActivity.this); }
        @JavascriptInterface public void requestNotifications() {
            runOnUiThread(() -> {
                if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    && !getPreferences(MODE_PRIVATE).getBoolean("askedNotifications", false)) {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("askedNotifications", true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
                } else {
                    startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                }
            });
        }
        @JavascriptInterface public void requestExactAlarms() {
            if (android.os.Build.VERSION.SDK_INT >= 31) runOnUiThread(() -> {
                Intent settings = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName()));
                try { startActivity(settings); } catch (android.content.ActivityNotFoundException ignored) { }
            });
        }
        @JavascriptInterface public void queueTest() { Reminders.test(DayFlowActivity.this); }
        @JavascriptInterface public void importBackup() {
            runOnUiThread(() -> {
                Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                open.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                try { startActivityForResult(open, IMPORT); }
                catch (android.content.ActivityNotFoundException ignored) { }
            });
        }
        @JavascriptInterface public void exportBackup(String json, String date) {
            if (json == null || !date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) return;
            runOnUiThread(() -> {
                backup = json;
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, "dayflow-export-" + date + ".json");
                try { startActivityForResult(save, EXPORT); }
                catch (android.content.ActivityNotFoundException e) { backup = null; }
            });
        }
    }
}

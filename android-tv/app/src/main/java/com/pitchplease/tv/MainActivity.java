package com.pitchplease.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Scanner;

/** Shows the big screen of a Pitch, Please server on a TV. */
public class MainActivity extends Activity {
    private static final long WAKING = 3 * 60 * 1000; // a sleeping free server needs about a minute

    private SharedPreferences saved;
    private FrameLayout root;
    private WebView web;
    private String server;
    private int attempt; // only the latest try to reach the server counts
    private volatile boolean typing; // a text field on the page has the focus
    private long backAt;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        saved = getPreferences(MODE_PRIVATE);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);
        server = saved.getString("server", BuildConfig.SERVER);
        if (server.isEmpty()) ask(null); else connect();
    }

    /* Finding the server */

    private void ask(String problem) {
        attempt++;
        LinearLayout page = page();
        page.addView(words("What's your server's address?", 30));
        page.addView(words(problem != null ? problem : "It ends in .onrender.com. You can leave that part out.", 18));
        EditText field = new EditText(this);
        field.setSingleLine();
        field.setTextSize(24);
        field.setTextColor(Color.WHITE);
        field.setHintTextColor(Color.GRAY);
        field.setHint("pitch-please");
        field.setText(server.replace("https://", ""));
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setImeOptions(EditorInfo.IME_ACTION_GO);
        page.addView(field, new LinearLayout.LayoutParams(dp(460), ViewGroup.LayoutParams.WRAP_CONTENT));
        Runnable go = () -> {
            String address = Address.from(field.getText().toString());
            if (address == null) { ask("That doesn't look like an address. Try again."); return; }
            server = address;
            connect();
        };
        field.setOnEditorActionListener((view, action, event) -> {
            if (event != null && event.getAction() != KeyEvent.ACTION_DOWN) return true;
            ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(view.getWindowToken(), 0);
            go.run();
            return true;
        });
        page.addView(button("Connect", go));
        show(page);
        field.requestFocus();
    }

    private void connect() {
        int mine = ++attempt;
        LinearLayout page = page();
        page.addView(words("Pitch, Please", 34));
        page.addView(words("Waking up the server. This can take a minute.", 18));
        page.addView(button("Change address", () -> ask(null)));
        show(page);
        String address = server;
        new Thread(() -> {
            long until = System.currentTimeMillis() + WAKING;
            boolean up = false;
            while (!up && mine == attempt && System.currentTimeMillis() < until) {
                up = answers(address);
                if (!up) try { Thread.sleep(3000); } catch (InterruptedException e) { return; }
            }
            boolean found = up;
            runOnUiThread(() -> {
                if (mine != attempt || isDestroyed()) return;
                if (found) { saved.edit().putString("server", address).apply(); open(); } else failed();
            });
        }).start();
    }

    private void failed() {
        LinearLayout page = page();
        page.addView(words("Can't reach the server", 30));
        page.addView(words(server.replace("https://", "") + " didn't answer. Check the address and the TV's internet.", 18));
        page.addView(button("Try again", this::connect));
        page.addView(button("Change address", () -> ask(null)));
        show(page);
    }

    /** True when a Pitch, Please server answers there. */
    private static boolean answers(String address) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address + "/healthz").openConnection();
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(70000);
            if (connection.getResponseCode() != 200) return false;
            try (InputStream in = connection.getInputStream(); Scanner text = new Scanner(in, "UTF-8")) {
                return text.hasNextLine() && text.nextLine().contains("\"ok\":true");
            }
        } catch (Exception e) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /* The party */

    @SuppressLint("SetJavaScriptEnabled")
    private void open() {
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true); // remembers the party
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true); // the page asks for a width that suits a TV
        settings.setLoadWithOverviewMode(true);
        settings.setAllowFileAccess(false);
        settings.setUserAgentString(settings.getUserAgentString() + " PitchPleaseTV/" + BuildConfig.VERSION_NAME);
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void typing(boolean on) { typing = on; }
        }, "PitchTV");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Links inside YouTube's player would replace the party.
                return request.isForMainFrame() && !Uri.parse(server).getHost().equals(request.getUrl().getHost());
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) connect();
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                connect();
                return true;
            }
        });
        WebView view = web;
        show(view);
        web = view;
        web.loadUrl(server + "/host");
        web.requestFocus();
    }

    /** Puts one thing on the screen, and closes the page that was there. */
    private void show(View view) {
        WebView old = web;
        root.removeAllViews();
        web = null;
        typing = false;
        if (old != null && old != view) old.destroy();
        root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /* The remote */

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (web == null) return super.dispatchKeyEvent(event);
        String ask = null;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE: ask = "play()"; break;
            case KeyEvent.KEYCODE_DPAD_CENTER:
                if (!typing) break;
                // Otherwise this counts as Enter, which would start the party before a name is typed.
                if (event.getAction() == KeyEvent.ACTION_UP) ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).showSoftInput(web, 0);
                return true;
            default:
        }
        if (ask == null) return super.dispatchKeyEvent(event);
        if (event.getAction() == KeyEvent.ACTION_DOWN) web.evaluateJavascript("window.pitchTV && pitchTV." + ask, null);
        return true;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("Boolean(window.pitchTV && pitchTV.back())", (closed) -> {
            if ("true".equals(closed)) return;
            if (System.currentTimeMillis() - backAt < 3000) { finish(); return; }
            backAt = System.currentTimeMillis();
            Toast.makeText(this, "Press Back again to leave the party", Toast.LENGTH_SHORT).show();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        attempt++;
        if (web != null) { root.removeAllViews(); web.destroy(); web = null; }
        super.onDestroy();
    }

    /* Plain screens */

    private LinearLayout page() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER);
        return page;
    }

    private TextView words(String text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER);
        view.setPadding(dp(24), dp(6), dp(24), dp(10));
        return view;
    }

    private Button button(String text, Runnable work) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(18);
        button.setOnClickListener((view) -> work.run());
        LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(dp(240), ViewGroup.LayoutParams.WRAP_CONTENT);
        place.topMargin = dp(12);
        button.setLayoutParams(place);
        return button;
    }

    private int dp(int size) { return Math.round(size * getResources().getDisplayMetrics().density); }
}

package live.botparty.app;

import android.app.UiModeManager;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class MainActivity extends BridgeActivity {

    /** What the page on the screen wants, see www/app.js. */
    record Look(boolean fullscreen, boolean hideBars, boolean black, boolean dark, String theme, boolean awake) {}

    private static final String LAST_PAGE = "page";
    private static final long FIRST_PAGE_MS = 20_000;
    private static final long PAGE_ANSWER_MS = 1_000;
    private static final long COOKIES_MS = 3_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean ready;
    /** The page that "Try again" opens. */
    private String unreachable;

    @Override
    protected void onCreate(Bundle state) {
        SplashScreen.installSplashScreen(this).setKeepOnScreenCondition(() -> !ready);
        var clear = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT);
        EdgeToEdge.enable(this, clear, clear);
        registerPlugin(PhonePlugin.class);
        super.onCreate(state);
        // Without a web view there is only the message of Capacitor.
        if (bridge == null) {
            ready = true;
            return;
        }

        WebView page = bridge.getWebView();
        page.setBackgroundColor(Color.TRANSPARENT);
        page.setOverScrollMode(View.OVER_SCROLL_NEVER);
        bridge.setWebViewClient(new SiteClient(bridge));
        page.setWebChromeClient(new BridgeWebChromeClient(bridge) {
            // Android shows a large grey play button until a video starts.
            @Override
            public Bitmap getDefaultVideoPoster() {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            }
        });
        keepClearOfBars();
        getOnBackPressedDispatcher().addCallback(this, new BackButton());

        // Android may have ended the app in the background. Then the same page opens again.
        String last = state == null ? null : state.getString(LAST_PAGE);
        open(last == null ? getIntent().getData() : Uri.parse(last));
        handler.postDelayed(() -> {
            if (ready) return;
            // A page that is only slow goes on loading.
            if (page.copyBackForwardList().getCurrentItem() == null) showOffline(page.getUrl());
            else ready = true;
        }, FIRST_PAGE_MS);
    }

    @Override
    public void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (bridge != null) state.putString(LAST_PAGE, bridge.getWebView().getUrl());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Also called at the start, before the page is there.
        if (ready) open(intent.getData());
    }

    @Override
    public void onPause() {
        super.onPause();
        saveCookies();
    }

    /** Android does it only every 30 seconds. Losing the newest cookie means signing in again. */
    private void saveCookies() {
        CookieManager.getInstance().flush();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    /** Other apps can send any address, only those of the website are opened. */
    private void open(Uri address) {
        Uri site = Uri.parse(bridge.getServerUrl());
        if (address == null || !site.getScheme().equals(address.getScheme()) || !site.getAuthority().equals(address.getAuthority())) {
            return;
        }
        bridge.getWebView().loadUrl(address.toString());
    }

    // ─── Screen ───────────────────────────────────────────────────

    private void keepClearOfBars() {
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), (view, insets) -> {
            // Hidden bars have no size here, the camera hole always has one.
            int covered = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            Insets bars = insets.getInsets(covered);
            Insets keyboard = insets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, keyboard.bottom));
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(covered, Insets.NONE)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build();
        });
    }

    void show(Look look) {
        int background = getColor(look.dark() ? R.color.background_dark : R.color.background_light);
        findViewById(android.R.id.content).setBackgroundColor(look.black() ? Color.BLACK : background);

        var bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(!look.dark());
        bars.setAppearanceLightNavigationBars(!look.dark());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (look.hideBars()) bars.hide(WindowInsetsCompat.Type.systemBars());
        else bars.show(WindowInsetsCompat.Type.systemBars());

        setRequestedOrientation(
            look.fullscreen() ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        );
        if (look.awake()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Remembered by Android, so the next start already has the colours chosen in the settings.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(UiModeManager.class).setApplicationNightMode(switch (look.theme()) {
                case "dark" -> UiModeManager.MODE_NIGHT_YES;
                case "light" -> UiModeManager.MODE_NIGHT_NO;
                default -> UiModeManager.MODE_NIGHT_AUTO;
            });
        }
    }

    void ready() {
        ready = true;
        WebView page = bridge.getWebView();
        if (unreachable != null && !bridge.getErrorUrl().equals(page.getUrl())) {
            // "Back" must not lead to the page without a connection.
            unreachable = null;
            page.clearHistory();
        }
        // Android writes the time since the start to its log.
        reportFullyDrawn();
    }

    void tap() {
        bridge.getWebView().performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
    }

    // ─── Sharing ──────────────────────────────────────────────────

    void share(String title, String text) {
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, text).putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TITLE, title);
        startActivity(Intent.createChooser(send, null));
    }

    void shareFile(String name, String text) {
        try {
            File folder = new File(getCacheDir(), "shared");
            File file = new File(folder, new File(name).getName());
            Files.createDirectories(folder.toPath());
            Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8));
            Uri address = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain");
            send.putExtra(Intent.EXTRA_STREAM, address).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(null, address));
            startActivity(Intent.createChooser(send, null));
        } catch (IOException error) {
            throw new IllegalStateException(error);
        }
    }

    // ─── No connection ────────────────────────────────────────────

    private void showOffline(String address) {
        String offline = bridge.getErrorUrl();
        if (address != null && !address.equals(offline)) unreachable = address;
        bridge.getWebView().loadUrl(offline);
    }

    void retry() {
        bridge.getWebView().loadUrl(unreachable == null ? bridge.getServerUrl() : unreachable);
    }

    private class SiteClient extends BridgeWebViewClient {

        SiteClient(Bridge bridge) {
            super(bridge);
        }

        // Capacitor shows its error page for every answer above 399, also for a robot that does not exist.
        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse answer) {
            int status = answer.getStatusCode();
            if (request.isForMainFrame() && status >= 502 && status <= 504) showOffline(request.getUrl().toString());
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showOffline(request.getUrl().toString());
        }

        @Override
        public void onPageFinished(WebView view, String address) {
            super.onPageFinished(view, address);
            // The website renews the sign-in right after loading.
            handler.postDelayed(MainActivity.this::saveCookies, COOKIES_MS);
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }

    private class BackButton extends OnBackPressedCallback {

        private final Runnable leave = () -> {
            waiting = false;
            WebView page = bridge.getWebView();
            if (page.canGoBack()) page.goBack();
            else moveTaskToBack(true);
        };
        private boolean waiting;

        BackButton() {
            super(true);
        }

        @Override
        public void handleOnBackPressed() {
            if (waiting) return;
            waiting = true;
            // A page that hangs gives no answer.
            handler.postDelayed(leave, PAGE_ANSWER_MS);
            bridge.getWebView().evaluateJavascript("window.botpartyBack?.()", closed -> {
                if (!waiting) return;
                handler.removeCallbacks(leave);
                if ("true".equals(closed)) waiting = false;
                else leave.run();
            });
        }
    }
}

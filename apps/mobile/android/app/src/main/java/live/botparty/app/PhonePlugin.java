package live.botparty.app;

import android.annotation.SuppressLint;
import androidx.webkit.WebViewCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** What www/app.js can ask for. */
@CapacitorPlugin(name = "Phone")
public class PhonePlugin extends Plugin {

    private MainActivity activity() {
        return (MainActivity) getActivity();
    }

    /** Runs before the first page is loaded, so the script is there from the beginning. */
    @SuppressLint("RequiresFeature") // Every web view that can show the website has it.
    @Override
    public void load() {
        try (InputStream file = getContext().getAssets().open("public/app.js")) {
            byte[] script = new byte[file.available()];
            for (int read = 0; read < script.length; ) read += file.read(script, read, script.length - read);
            WebViewCompat.addDocumentStartJavaScript(
                getBridge().getWebView(),
                new String(script, StandardCharsets.UTF_8),
                getBridge().getAllowedOriginRules()
            );
        } catch (IOException error) {
            throw new IllegalStateException("www/app.js is missing. Run \"cap sync\".", error);
        }
    }

    @PluginMethod
    public void show(PluginCall call) {
        var look = new MainActivity.Look(
            call.getBoolean("fullscreen", false),
            call.getBoolean("hideBars", false),
            call.getBoolean("black", false),
            call.getBoolean("dark", false),
            call.getString("theme", "system"),
            call.getBoolean("awake", false)
        );
        answer(call, () -> activity().show(look));
    }

    @PluginMethod
    public void ready(PluginCall call) {
        answer(call, activity()::ready);
    }

    /** The page for a missing connection has its own address here. */
    @PluginMethod
    public void website(PluginCall call) {
        call.resolve(new JSObject().put("address", getBridge().getServerUrl()));
    }

    @PluginMethod
    public void retry(PluginCall call) {
        answer(call, activity()::retry);
    }

    @PluginMethod
    public void tap(PluginCall call) {
        answer(call, activity()::tap);
    }

    @PluginMethod
    public void share(PluginCall call) {
        answer(call, () -> activity().share(call.getString("title", ""), call.getString("text", "")));
    }

    @PluginMethod
    public void save(PluginCall call) {
        answer(call, () -> activity().shareFile(call.getString("name", "botparty.txt"), call.getString("text", "")));
    }

    private void answer(PluginCall call, Runnable work) {
        getActivity().runOnUiThread(() -> {
            work.run();
            call.resolve();
        });
    }
}

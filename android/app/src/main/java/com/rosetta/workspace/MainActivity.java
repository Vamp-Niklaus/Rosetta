package com.rosetta.workspace;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        handleShareIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return;

        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text == null || text.trim().isEmpty()) return;

        try {
            JSONObject payload = new JSONObject();
            payload.put("text", text.trim());
            payload.put("subject", subject != null ? subject.trim() : "");
            String json = JSONObject.quote(payload.toString());
            String js = "try { localStorage.setItem('rosetta_pending_share', " + json + "); "
                    + "window.dispatchEvent(new CustomEvent('rosetta-share', { detail: JSON.parse(" + json + ") })); } catch(e) {}";

            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().postDelayed(() -> {
                    if (this.bridge != null && this.bridge.getWebView() != null) {
                        this.bridge.getWebView().evaluateJavascript(js, null);
                    }
                }, 400);
            }
        } catch (Exception ignored) {
        }
    }
}

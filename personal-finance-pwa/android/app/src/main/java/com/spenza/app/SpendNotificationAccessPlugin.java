package com.spenza.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SpendNotificationAccess")
public class SpendNotificationAccessPlugin extends Plugin {
    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("supported", true);
        boolean granted = isNotificationListenerEnabled();
        // Access granted but the system never bound us (common after OEM background kills):
        // ask it to rebind now instead of silently missing alerts.
        if (granted && !SpendNotificationListenerService.isConnected()) {
            SpendNotificationListenerService.requestRebindNow(getContext());
        }
        result.put("permissionGranted", granted);
        result.put("listenerConnected", SpendNotificationListenerService.isConnected());
        result.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase());
        result.put(
            "promptEnabled",
            WidgetExpenseQueue.prefs(getContext())
                .getBoolean(WidgetExpenseConstants.SPEND_NOTIFICATION_PROMPTS_ENABLED_KEY, false)
        );
        call.resolve(result);
    }

    @PluginMethod
    public void setPromptEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        WidgetExpenseQueue.prefs(getContext())
            .edit()
            .putBoolean(WidgetExpenseConstants.SPEND_NOTIFICATION_PROMPTS_ENABLED_KEY, enabled)
            .apply();
        getStatus(call);
    }

    /**
     * Parses user-pasted/shared message text with the SAME classifier the listener uses.
     * No SMS permission, no side effects except handing a bank statement to the existing
     * statement-detection store. The caller dedupes and writes the inbox item.
     */
    @PluginMethod
    public void parseMessage(PluginCall call) {
        String text = call.getString("text", "");
        String currency = call.getString("currency", "INR");
        String pkg = "com.google.android.apps.messaging"; // pasted text is treated as an SMS source
        JSObject result = new JSObject();
        try {
            SpendNotificationClassifier.Classification classification =
                SpendNotificationClassifier.classify(text, pkg, currency);
            if (classification.type == SpendNotificationClassifier.Type.CARD_STATEMENT) {
                if (classification.statement != null) {
                    CardStatementDetections.append(getContext(), classification.statement);
                }
                result.put("result", "statement");
                call.resolve(result);
                return;
            }
            SpendNotificationListenerService.SpendCandidate candidate =
                SpendNotificationListenerService.SpendCandidate.from(text, pkg, currency);
            if (candidate == null) {
                result.put("result", "unrecognized");
            } else {
                result.put("result", "candidate");
                result.put("kind", candidate.inboxKind());
                result.put("amount", candidate.amount);
                result.put("currency", candidate.currency);
                result.put("comment", candidate.comment);
                result.put("sourceApp", pkg);
                if (candidate.cardLast4 != null) result.put("cardLast4", candidate.cardLast4);
            }
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not parse message");
        }
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    /** Opens the best available background-activity screen (ColorOS autostart/battery, else Android's). */
    @PluginMethod
    public void openBackgroundSettings(PluginCall call) {
        Context context = getContext();
        Intent[] candidates = new Intent[] {
            new Intent().setComponent(new ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
            new Intent().setComponent(new ComponentName("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity")),
            new Intent().setComponent(new ComponentName("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity")),
            new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.getPackageName(), null))
        };
        for (Intent intent : candidates) {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(context.getPackageManager()) == null) continue;
                context.startActivity(intent);
                call.resolve();
                return;
            } catch (Exception ignored) {
                // Try the next candidate.
            }
        }
        call.reject("No background settings screen available");
    }

    private boolean isNotificationListenerEnabled() {
        String enabledListeners = Settings.Secure.getString(
            getContext().getContentResolver(),
            "enabled_notification_listeners"
        );
        if (TextUtils.isEmpty(enabledListeners)) return false;
        ComponentName expected = new ComponentName(getContext(), SpendNotificationListenerService.class);
        String expectedLong = expected.flattenToString();
        String expectedShort = expected.flattenToShortString();
        String[] entries = enabledListeners.split(":");
        for (String entry : entries) {
            if (expectedLong.equalsIgnoreCase(entry) || expectedShort.equalsIgnoreCase(entry)) return true;
            ComponentName enabled = ComponentName.unflattenFromString(entry);
            if (enabled != null
                && expected.getPackageName().equals(enabled.getPackageName())
                && expected.getClassName().equals(enabled.getClassName())) {
                return true;
            }
        }
        return false;
    }
}

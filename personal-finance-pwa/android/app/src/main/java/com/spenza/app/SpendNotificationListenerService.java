package com.spenza.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class SpendNotificationListenerService extends NotificationListenerService {
    private static final String TAG = "SpendNotification";
    private static final long DEDUPE_WINDOW_MS = 10 * 60 * 1000L;

    private static final long MESSAGE_DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000L;
    private static final int MAX_MESSAGES_PER_POST = 10;
    private static final Object DEDUPE_LOCK = new Object();
    private static volatile boolean connected = false;

    static boolean isConnected() {
        return connected;
    }

    /**
     * ColorOS/realme (and other aggressive OEMs) can leave the listener unbound even though
     * notification access is granted. Toggling the component and calling requestRebind
     * makes the system bind it again without the user revisiting Settings.
     */
    static void requestRebindNow(Context context) {
        try {
            ComponentName component = new ComponentName(context, SpendNotificationListenerService.class);
            PackageManager pm = context.getPackageManager();
            pm.setComponentEnabledSetting(component, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            pm.setComponentEnabledSetting(component, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                NotificationListenerService.requestRebind(component);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not request listener rebind", e);
        }
    }

    /** Delayed so a normal system bind after process start can finish first. */
    static void requestRebindIfStale(final Context context) {
        final Context app = context.getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            boolean enabled = WidgetExpenseQueue.prefs(app)
                .getBoolean(WidgetExpenseConstants.SPEND_NOTIFICATION_PROMPTS_ENABLED_KEY, false);
            if (enabled && !connected) requestRebindNow(app);
        }, 4000L);
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        connected = true;
        Log.d(TAG, "Notification listener connected");
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        connected = false;
        Log.d(TAG, "Notification listener disconnected");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            requestRebind(new ComponentName(this, SpendNotificationListenerService.class));
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handlePosted(sbn);
        } catch (Exception e) {
            // Never let one odd notification break the listener.
            Log.e(TAG, "Failed to process notification", e);
        }
    }

    private void handlePosted(StatusBarNotification sbn) {
        if (sbn == null || sbn.getNotification() == null) return;
        if (getPackageName().equals(sbn.getPackageName())) return;
        if (!isPromptEnabled()) return;

        Notification notification = sbn.getNotification();
        if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;
        if (notification.extras == null) return;

        String currency = currentCurrency();
        String pkg = sbn.getPackageName();

        // Google Messages re-posts one conversation notification per sender and lists the
        // recent messages in EXTRA_MESSAGES (and a group summary lists them again). Handle
        // each message on its own, de-duplicated by message identity, instead of gluing
        // old and new messages into one string (which let an old OTP/"failed" message
        // veto a new debit, or hid a new debit behind an old amount).
        List<String[]> units = collectMessageUnits(notification);
        boolean isGroupSummary = (notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0;
        // A bare group summary only repeats its children's text; each child is delivered on
        // its own, so skip the summary unless it carries real message objects (deduped above).
        if (units.isEmpty() && !isGroupSummary) {
            String text = collectText(notification);
            if (!text.isEmpty()) units.add(new String[] { text, null });
        }
        for (String[] unit : units) {
            processUnit(unit[0], unit[1], pkg, currency);
        }
    }

    /** Returns {text, identity} pairs, newest last, capped. Empty when not message/inbox style. */
    private List<String[]> collectMessageUnits(Notification notification) {
        List<String[]> units = new ArrayList<>();
        Bundle extras = notification.extras;
        Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (messages != null) {
            for (Parcelable parcelable : messages) {
                if (!(parcelable instanceof Bundle)) continue;
                Bundle message = (Bundle) parcelable;
                CharSequence text = message.getCharSequence("text");
                if (text == null || text.toString().trim().isEmpty()) continue;
                String value = text.toString().trim();
                units.add(new String[] { value, "m:" + message.getLong("time", 0) + ":" + value.hashCode() });
            }
        }
        if (units.isEmpty() && (notification.flags & Notification.FLAG_GROUP_SUMMARY) == 0) {
            CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null) {
                for (CharSequence line : lines) {
                    if (line == null || line.toString().trim().isEmpty()) continue;
                    String value = line.toString().trim();
                    units.add(new String[] { value, "l:" + value.hashCode() });
                }
            }
        }
        // Newest messages are last; only look at the most recent few.
        while (units.size() > MAX_MESSAGES_PER_POST) units.remove(0);
        return units;
    }

    private void processUnit(String text, String identity, String pkg, String currency) {
        // A bank's credit-card statement message is the truth for the bill, not
        // a spend: hand its figures to the app instead of prompting.
        SpendNotificationClassifier.Classification classification =
            SpendNotificationClassifier.classify(text, pkg, currency);
        if (classification.type == SpendNotificationClassifier.Type.CARD_STATEMENT) {
            if (classification.statement != null && CardStatementDetections.append(this, classification.statement)) {
                showStatementDetected(classification.statement, currency);
            }
            return;
        }

        SpendCandidate candidate = SpendCandidate.from(text, pkg, currency);
        if (candidate == null) return;
        if (isDuplicate(candidate, identity)) return;
        // Persist BEFORE prompting: a swiped/cleared prompt (or a denied
        // POST_NOTIFICATIONS permission) must not lose the detection. The
        // in-app /notifications screen recovers pending items from this inbox.
        String inboxId = NotificationInbox.append(
            this,
            candidate.inboxKind(),
            candidate.amount,
            candidate.currency,
            candidate.comment,
            candidate.sourcePackage,
            candidate.cardLast4
        );
        showPrompt(candidate, inboxId);
    }

    private boolean isPromptEnabled() {
        return WidgetExpenseQueue.prefs(this)
            .getBoolean(WidgetExpenseConstants.SPEND_NOTIFICATION_PROMPTS_ENABLED_KEY, false);
    }

    private String collectText(Notification notification) {
        StringBuilder builder = new StringBuilder();
        addText(builder, notification.extras.getCharSequence(Notification.EXTRA_TITLE));
        addText(builder, notification.extras.getCharSequence(Notification.EXTRA_TEXT));
        addText(builder, notification.extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        addText(builder, notification.extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
        CharSequence[] lines = notification.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null) {
            for (CharSequence line : lines) addText(builder, line);
        }
        Parcelable[] messages = notification.extras.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (messages != null) {
            for (Parcelable parcelable : messages) {
                if (parcelable instanceof Bundle) {
                    addText(builder, ((Bundle) parcelable).getCharSequence("text"));
                }
            }
        }
        return builder.toString().trim();
    }

    private void addText(StringBuilder builder, CharSequence text) {
        if (text == null) return;
        String value = text.toString().trim();
        if (value.isEmpty()) return;
        if (builder.length() > 0) builder.append(' ');
        builder.append(value);
    }

    private boolean isDuplicate(SpendCandidate candidate, String identity) {
        SharedPreferences prefs = WidgetExpenseQueue.prefs(this);
        long now = System.currentTimeMillis();
        // Message-identity keys are exact (timestamp + text), so a long window is safe and
        // stops a re-posted conversation from re-prompting; plain notifications keep 10 min.
        String key = identity != null ? candidate.sourcePackage + ":" + identity : candidate.dedupeKey();
        long window = identity != null ? MESSAGE_DEDUPE_WINDOW_MS : DEDUPE_WINDOW_MS;
        String prefKey = WidgetExpenseConstants.SPEND_NOTIFICATION_DEDUPE_KEY + "_log";
        synchronized (DEDUPE_LOCK) {
            RecentKeyLog log = RecentKeyLog.check(prefs.getString(prefKey, ""), key, now, window);
            if (log.seen) return true;
            prefs.edit().putString(prefKey, log.serialized).apply();
            return false;
        }
    }

    private void showPrompt(SpendCandidate candidate, String inboxId) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            Log.d(TAG, "Cannot show spend prompt without POST_NOTIFICATIONS permission");
            return;
        }

        NotificationChannelManager.createNotificationChannels(this);
        Intent intent = new Intent(this, ExpenseWidgetActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(WidgetExpenseConstants.WIDGET_CATEGORY_EXTRA, WidgetExpenseConstants.TYPE_MISC);
        intent.putExtra(WidgetExpenseConstants.WIDGET_AMOUNT_EXTRA, candidate.amount);
        intent.putExtra(WidgetExpenseConstants.WIDGET_COMMENT_EXTRA, candidate.comment);
        intent.putExtra(WidgetExpenseConstants.WIDGET_SOURCE_EXTRA, WidgetExpenseConstants.WIDGET_SOURCE_NOTIFICATION_PROMPT);
        intent.putExtra(WidgetExpenseConstants.WIDGET_AMOUNT_KIND_EXTRA, candidate.amountKind);
        intent.putExtra(WidgetExpenseConstants.WIDGET_IS_CREDIT_CARD_EXTRA, candidate.isCreditCard);
        if (candidate.cardLast4 != null) {
            intent.putExtra(WidgetExpenseConstants.WIDGET_CC_LAST4_EXTRA, candidate.cardLast4);
        }
        intent.putExtra(WidgetExpenseConstants.WIDGET_IS_SALARY_EXTRA, candidate.isSalary);
        if (inboxId != null) {
            intent.putExtra(WidgetExpenseConstants.WIDGET_INBOX_ID_EXTRA, inboxId);
        }

        int requestCode = (int) (System.currentTimeMillis() % Integer.MAX_VALUE);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            this,
            NotificationChannelManager.CHANNEL_ID_SPEND_PROMPTS
        )
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(promptTitle(candidate))
            .setContentText(promptBody(candidate))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(promptBody(candidate)))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);

        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.notify(42_200 + Math.abs(candidate.dedupeKey().hashCode() % 500), builder.build());
        }
    }

    /** Tells the user a statement was captured; tapping opens the app, which confirms or asks. */
    private void showStatementDetected(SpendNotificationClassifier.StatementInfo statement, String currency) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch == null) return;
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        NotificationChannelManager.createNotificationChannels(this);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            42_900,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String symbol = "USD".equals(currency) ? "$" : "AED".equals(currency) ? "AED " : "₹";
        String body = "Total due " + symbol + String.format(Locale.US, "%,.2f", statement.amount)
            + (statement.cardLast4 != null ? " on card ending " + statement.cardLast4 : "")
            + ". Tap to confirm it in Spenza.";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            this,
            NotificationChannelManager.CHANNEL_ID_SPEND_PROMPTS
        )
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Credit card statement detected")
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);

        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) {
            int suffix = statement.cardLast4 != null ? Math.abs(statement.cardLast4.hashCode() % 90) : 0;
            manager.notify(42_900 + suffix, builder.build());
        }
    }

    private String promptTitle(SpendCandidate candidate) {
        if (candidate.isCcPayment()) return "Credit card bill paid?";
        if (candidate.isCredit()) return candidate.isSalary ? "Salary received?" : "Record received money?";
        return "Log this expense?";
    }

    private String promptBody(SpendCandidate candidate) {
        if (candidate.isCcPayment()) {
            return "Detected a " + candidate.displayAmount() + " credit card payment. Tap to update your card and account.";
        }
        if (candidate.isCredit()) {
            return candidate.isSalary
                ? "Detected " + candidate.displayAmount() + " salary credited. Tap to add it to your account."
                : "Detected " + candidate.displayAmount() + " received. Tap to review and save.";
        }
        return "Detected " + candidate.displayAmount() + " spent. Tap to review and save.";
    }

    private String currentCurrency() {
        SharedPreferences prefs = WidgetExpenseQueue.prefs(this);
        String savedCurrency = prefs.getString(WidgetExpenseConstants.CURRENCY_KEY, null);
        if ("USD".equalsIgnoreCase(savedCurrency)) return "USD";
        if ("AED".equalsIgnoreCase(savedCurrency)) return "AED";
        if ("INR".equalsIgnoreCase(savedCurrency)) return "INR";

        String raw = prefs.getString(WidgetExpenseConstants.LOCAL_BACKUP_CACHE_KEY, null);
        if (raw != null) {
            try {
                JSONObject root = new JSONObject(raw);
                JSONObject doc = root.optJSONObject("doc");
                JSONObject metadata = doc == null ? null : doc.optJSONObject("metadata");
                String currency = metadata == null ? null : metadata.optString("currency", null);
                if ("USD".equalsIgnoreCase(currency)) return "USD";
                if ("AED".equalsIgnoreCase(currency)) return "AED";
                if ("INR".equalsIgnoreCase(currency)) return "INR";
            } catch (Exception ignored) {
                // Use app default.
            }
        }
        return "INR";
    }

    /** Package-private: also used by SpendNotificationAccessPlugin.parseMessage (pasted text) so parsing is never forked. */
    static final class SpendCandidate {
        final double amount;
        final String comment;
        final String sourcePackage;
        final String currency;
        final String amountKind;
        final boolean isCreditCard;
        final String cardLast4;
        final boolean isSalary;

        private SpendCandidate(double amount, String comment, String sourcePackage, String currency, String amountKind, boolean isCreditCard, String cardLast4, boolean isSalary) {
            this.amount = amount;
            this.comment = comment;
            this.sourcePackage = sourcePackage == null ? "" : sourcePackage;
            this.currency = normalizeCurrency(currency);
            this.amountKind = WidgetExpenseConstants.WIDGET_AMOUNT_KIND_CREDIT.equals(amountKind)
                || WidgetExpenseConstants.WIDGET_AMOUNT_KIND_CC_PAYMENT.equals(amountKind)
                ? amountKind
                : WidgetExpenseConstants.WIDGET_AMOUNT_KIND_EXPENSE;
            this.isCreditCard = isCreditCard;
            this.cardLast4 = cardLast4;
            this.isSalary = isSalary;
        }

        static SpendCandidate from(String rawText, String sourcePackage, String currency) {
            if (TextUtils.isEmpty(rawText)) return null;
            SpendNotificationClassifier.Classification classification =
                SpendNotificationClassifier.classify(rawText, sourcePackage, currency);
            if (!classification.shouldPrompt()) return null;

            String normalized = classification.normalizedText;
            String comment = normalized.length() > 90 ? normalized.substring(0, 87).trim() + "..." : normalized;
            String amountKind;
            if (classification.type == SpendNotificationClassifier.Type.INCOME_OR_REFUND) {
                amountKind = WidgetExpenseConstants.WIDGET_AMOUNT_KIND_CREDIT;
            } else if (classification.type == SpendNotificationClassifier.Type.CREDIT_CARD_PAYMENT) {
                amountKind = WidgetExpenseConstants.WIDGET_AMOUNT_KIND_CC_PAYMENT;
            } else {
                amountKind = WidgetExpenseConstants.WIDGET_AMOUNT_KIND_EXPENSE;
            }
            return new SpendCandidate(classification.amount, comment, sourcePackage, currency, amountKind, classification.isCreditCard, classification.cardLast4, classification.isSalary);
        }

        boolean isCredit() {
            return WidgetExpenseConstants.WIDGET_AMOUNT_KIND_CREDIT.equals(amountKind);
        }

        boolean isCcPayment() {
            return WidgetExpenseConstants.WIDGET_AMOUNT_KIND_CC_PAYMENT.equals(amountKind);
        }

        /** Inbox kind for the persisted detection record. */
        String inboxKind() {
            if (isCcPayment()) return "cc-payment";
            if (isCredit()) return isSalary ? "salary" : "income";
            return isCreditCard ? "cc-spend" : "expense";
        }

        String displayAmount() {
            return currencySymbol(currency) + String.format(Locale.US, "%.0f", Math.max(0, amount));
        }

        String dedupeKey() {
            return sourcePackage + ":" + amountKind + ":" + currency + ":" + WidgetExpenseUtils.roundMoney(amount) + ":" + comment.hashCode();
        }

        private static String normalizeCurrency(String currency) {
            if ("USD".equalsIgnoreCase(currency)) return "USD";
            if ("AED".equalsIgnoreCase(currency)) return "AED";
            return "INR";
        }

        private static String currencySymbol(String currency) {
            switch (currency) {
                case "USD":
                    return "$";
                case "AED":
                    return "AED ";
                case "INR":
                default:
                    return "₹";
            }
        }
    }
}

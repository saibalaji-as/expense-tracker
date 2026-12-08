# Spenza Project Context

## Scope
- Product: Spenza personal/household expense tracker.
- Primary app root: `personal-finance-pwa/`.
- Hosting config: `personal-finance-pwa/firebase.json` and `.firebaserc`.
- Legacy Netlify functions config: repository-level `netlify.toml`.
- App targets:
  - Web PWA deployed to Firebase Hosting at `https://spenza-finance.web.app`.
  - Android shell through Capacitor.
- Current source of truth for user data: Google Drive JSON backup, not Google Sheets.
- Returning users also keep a local cached copy of the active Drive backup for fast startup; Drive remains authoritative and syncs after launch when a Google access token is available.

## Tech Stack
- Angular `^21.1.0`, standalone components, strict templates, zoneless change detection.
- TypeScript `~5.9.2`, strict compiler settings, ES2022 target.
- State: `@ngrx/signals` signal store plus Angular `signal`/`computed`/`effect`.
- UI: Tailwind CSS `^3.4.19`, CSS custom properties, light/dark themes, Lucide icons via `lucide-angular`.
- Charts: Chart.js `^4.5.1` through `ng2-charts`.
- Persistence:
  - Capacitor Preferences for local key/value cache and local backup snapshot (`spenza_drive_backup_snapshot_v1`) for fast returning-user startup.
  - Google Drive API JSON files (`appDataFolder/spenza-backup.json` and `spenza-config.json`) for authoritative app data/config.
  - IndexedDB via `idb` for unsaved Daily expense draft & receipt persistence (`spenza-daily-draft`).
  - Firestore for Family Ledger (`families/*/ledger`), Circles (`circles/*`), FCM token registry (`users`), reminders (`users/*/reminders`), subscription status (`users/*/subscription`), `googleTokens`, and MCP OAuth/grants.
- Native/mobile:
  - Capacitor `^8.3.x`.
  - `@capacitor/browser` for opening the Firebase-hosted subscription page from native Android.
  - `@capgo/capacitor-social-login` for native Google sign-in.
  - Capacitor local and push notifications.
- AI/OCR:
  - Local OCR: `tesseract.js` with `eng+tam+hin`.
  - PDF parsing/rendering: `pdfjs-dist` (legacy build via `loadPdfJs()`).
  - AI calls are proxied through Firebase Functions (hosted Groq for text, Gemini for receipts, with optional user-supplied BYOK keys); only the native Android widget voice path still points to the legacy Netlify `parse-voice-expense` URL.
- Tests:
  - Angular unit-test builder + Vitest config for `src/**/*.spec.ts`.
  - Firebase Functions tests under `functions/src/*.test.ts`.
  - Firestore rules tests under `firestore-tests/rules.spec.ts` and Playwright E2E under `e2e/`.

## Build And Deployment
- Firebase Hosting:
  - GitHub Actions workflow: `.github/workflows/deploy-firebase.yml`.
  - Firebase project: `spenza-notifications`.
  - Hosting target/site: `spenza-site` / `spenza-finance`.
  - Public directory: `dist/personal-finance-pwa/browser`.
  - Deploy workflow runs a `test` job (app unit tests, functions tests, Firestore rules tests), then ships Hosting, subscription-handoff Functions, Razorpay Functions, and `mcp`.
  - Deploy workflow injects the live Razorpay key into built `index.html` from GitHub secrets and validates that the placeholder was replaced with an `rzp_live_` or `rzp_test_` key before deploying.
- Firebase Functions:
  - Source: `personal-finance-pwa/functions`.
  - Runtime: Node.js 22.
  - Covers Razorpay billing/webhooks, subscription handoff, family & family-ledger, circles, FCM & reminders, Google OAuth token refresh, AI endpoints, and MCP.
- Netlify:
  - `personal-finance-pwa/netlify/` has been deleted; repository-level `netlify.toml` remains for static SPA config only.
- Angular production build:
  - Output hashing enabled.
  - Service worker enabled through `ngsw-config.json`.
  - Environment file replacement: `environment.ts` -> `environment.prod.ts`.
  - Initial bundle warning/error budgets: `500kB`/`1MB`.
  - Component style budgets: `4kB`/`8kB` (or `anyComponentStyle` limits in `angular.json`).
- Capacitor config:
  - `appId`: `com.spenza.app`.
  - `appName`: `Spenza`.
  - `webDir`: `dist/personal-finance-pwa/browser`.
  - Firebase Functions base URL comes from `environment.firebaseFunctionsUrl`; native widget voice still points to `WidgetExpenseConstants.FUNCTIONS_BASE_URL` on Netlify.
- Firebase `sendScheduledReminders` (one scheduled function; replaced `sendReminders` + `sendDueReminders` in S-08):
  - Runs every minute. Daily part reads ONLY web devices whose `nextReminderAt` (next UTC instant of the device's local reminder time) is due; datetime part delivers `users/{uid}/reminders`.
  - Android never gets a server push for the daily reminder: it uses a local notification (`on:{hour,minute}` + `allowWhileIdle`, re-armed on app start and resume). `registerToken` deletes `nextReminderAt` for native devices.
  - Hourly slots (08:00-22:00) were removed (D-16); only devices with the daily reminder on are pushed.

## Runtime Configuration
- Web OAuth client ID is currently injected in `src/index.html` through `window.__GOOGLE_CLIENT_ID__`.
- Native Google sign-in initializes the plugin with the Web OAuth client ID from `AuthService`. Google Cloud must also contain an Android OAuth client for package `com.spenza.app` whose SHA-1 matches the exact APK signer.
- Firebase web config and VAPID key are in `src/app/core/config/firebase.config.ts`.
- Netlify environment variables: no longer required (functions removed).
- Firebase Functions required secrets (set via `firebase functions:secrets:set`):
  - `GROQ_API_KEY` — Groq API key for hosted AI text tasks (insights, voice). Free tier.
  - `GEMINI_API_KEY` — Google Gemini key for hosted receipt extraction (multimodal).
  - Optional `GEMINI_MODEL` env var for Gemini model override on user-key path.
- Firebase Functions subscription environment variables:
  - `RAZORPAY_KEY_ID`
  - `RAZORPAY_KEY_SECRET`
  - `RAZORPAY_PLAN_MONTHLY_ID`
  - `RAZORPAY_PLAN_YEARLY_ID`
  - `RAZORPAY_WEBHOOK_SECRET`
- Native widget voice URL (`WidgetExpenseConstants.FUNCTIONS_BASE_URL`): `https://spenzaio.netlify.app/.netlify/functions`.
- Production web host and subscription page: `https://spenza-finance.web.app/#/subscribe` (custom domain `https://spenza.site`).
- Firebase Functions base URL: `https://us-central1-spenza-notifications.cloudfunctions.net`.

## Routing Rules
- Router uses hash location strategy (`/#/daily`) with lazy standalone routes (see `ai/CODE_MAP.md` §1 for the full route table).
- After Drive backup data loads, `/daily`, `/monthly`, and `/dashboard` require `metadata.monthlyIncome > 0`; zero-income users are redirected to `/limits?onboarding=income`. `/limits` and `/settings` stay accessible while gated.

## Authentication And Authorization
- `AuthService` is the only owner of Google auth state and access tokens.
- Web auth:
  - Uses Google Identity Services from `https://accounts.google.com/gsi/client`.
  - Token client requests all scopes.
  - Silent token refresh is attempted by `ensureToken()` with `prompt: ''`.
  - If a restored web session has no live token, route to `/auth/callback`.
- Native auth:
  - Uses `@capgo/capacitor-social-login`.
  - Initializes Google provider once in service constructor.
  - Requests online access token through Google login.
  - On native only, `AuthService` also stores the latest short-lived Google access token and expiry in Capacitor Preferences for the standalone Android home screen widget sync path (cleared on sign-out, scope-version mismatch, and full Preferences clear).
- Required scopes:
  - Drive appDataFolder: `https://www.googleapis.com/auth/drive.appdata`.
  - Full Drive scope removed in v8 — family sync now uses Firestore, not shared Drive files.
  - Spreadsheets scope removed in v9 — Sheets import feature removed.
- Scope version `SCOPE_VERSION = '9'`; mismatch clears cached auth state to force re-consent.
- `authGuard` waits for `AuthService.sessionRestored` before deciding.
- `setupGuard` waits for auth/session and backup-mode cache, then routes users to mode/family setup when required.
- `authInterceptor` only intercepts URLs containing `googleapis.com`; on 401 it calls `ensureToken()` and retries once.
- `AuthService` signs into Firebase Auth with the Google credential when possible and caches `firebase_uid`; Firebase-auth failure remains non-blocking for Drive-backed features.
- On Drive config bootstrap 403, the app clears the in-memory Google token and routes to `/auth/callback` for fresh consent instead of treating the user as new.

## Subscription And Payments
- `SubscriptionService` reads `users/{uid}/subscription/status` from Firestore and exposes active Pro state.
- Firestore rules allow authenticated users to read only their own subscription status; client writes are denied.
- Pro access gates Family mode and user-triggered Dashboard Gemini insights.
- Web purchase flow:
  - `/subscribe` offers monthly and yearly Pro plans.
  - `PaymentService.openRazorpay()` is the active checkout path. Stripe and country-based provider selection are intentionally not exposed.
  - Firebase Functions own provider secrets, payment verification, webhook handling, and Firestore subscription-status writes.
  - Razorpay verification fetches the subscription server-side and uses the authoritative plan/current-period data for Firestore status.
- Native Android purchase flow:
  - Native Settings shows a `Manage Subscription` action instead of rendering the purchase route inside the Capacitor WebView.
  - Native Pro redirects request a five-minute Firebase subscription handoff code and open `https://spenza-finance.web.app/#/subscribe?handoff=...` through `@capacitor/browser`.
  - The external subscription page removes the handoff code from browser history before redemption. The backend permits same-code redemption retries for 60 seconds after the first redemption so mobile-browser route re-entry cannot strand checkout without Firebase Auth.
  - The external browser silently redeems the handoff for a Firebase custom token, so an already signed-in mobile user does not have to sign in again before checkout.
  - The Firebase Functions runtime service account must have `roles/iam.serviceAccountTokenCreator` on itself so Firebase Admin can sign handoff custom tokens.
  - Redemption marks a handoff as redeemed only after custom-token creation succeeds, so infrastructure failures do not consume the browser link.
  - Payment API calls send a Firebase ID token; Firebase Functions verify the token and derive the UID server-side rather than accepting a client-controlled UID.
  - Do not use the Netlify app URL for subscription-page navigation.

## Native Android Home Screen Widget
- Android-only standalone quick expense widget is implemented under `android/app/src/main/java/com/spenza/app/` and Android resources.
- Widget entry points:
  - `ExpenseWidgetProvider`: home screen `AppWidgetProvider` with quick expense actions plus a dedicated credit action.
  - `ExpenseWidgetActivity`: lightweight native Activity for amount/comment/mic input; does not launch the Capacitor WebView app.
  - `WidgetExpenseQueue`: local queue stored in Capacitor Preferences under `spenza_widget_expense_queue_v1`.
  - `WidgetExpenseSyncWorker`: WorkManager one-shot network-constrained sync to Google Drive.
- Widget categories map to canonical app expense types:
  - Food -> `Food & Groceries`
  - Transport -> `Transportation`
  - Entertainment -> `Entertainment`
  - Shopping -> `Shopping/Clothing` when the launcher reports enough width for a fifth action.
  - More -> opens the native quick-expense form with all predefined app categories available in-form, including `Miscellaneous`.
  - Credit -> opens the native account-adjustment form directly so users can increase a selected finance-account balance.
- Voice smart-fill:
  - Uses Android `SpeechRecognizer` for transcript capture.
  - If local AI settings contain a user Gemini key, calls production `parse-voice-expense` Netlify function with the same allowed categories.
  - If Gemini is unavailable/missing, typed or spoken comment remains and amount can be entered manually.
- Widget sync behavior:
  - Saves confirmed widget expenses and received-money account adjustments to local queue first.
  - Widget expense entries include the selected payment account when active finance accounts exist; the native dialog preselects the default account and lets the user change it.
  - Queue items carry `kind: 'expense'` with an `entry` or `kind: 'adjustment'` with an account-balance `adjustment`.
  - Sync reads active backup mode/config from Capacitor Preferences.
  - Firestore family mode pushes queued expense/adjustment items to `commitFamilyLedger` first (using the Firebase refresh token, independent of the Google Drive token) and tags them `familySynced` for the Angular flush; single/legacy modes write to Drive (`spenza-backup.json` in `appDataFolder` or cached `spenza_shared_file_id`).
  - Merges queued expenses into Drive backup JSON by `id`; linked widget expenses deduct the selected account balance exactly once, while queued adjustments increase the selected account balance and append to `accountAdjustments` by `id`.
  - Updates `lastUpdated` and refreshes `spenza_drive_backup_snapshot_v1` after successful Drive write.
  - Queue items are tagged with the Google email active at queue time and are not synced into a different active account.
  - Android WorkManager background sync is best-effort and may be delayed by the OS.
  - The Angular `ExpenseStore` also flushes `spenza_widget_expense_queue_v1` on cached startup, Drive bootstrap, and Drive refresh so opening the app makes widget expenses/adjustments visible and persisted without waiting for WorkManager timing.
- Widget daily insight:
  - `ExpenseWidgetProvider` reads `spenza_drive_backup_snapshot_v1` plus current-account queued widget entries (and `PartnerPendingStore` overlay) to display today's spend, calculated daily budget, progress, and yesterday comparison.
  - Daily budget is derived from configured limits and monthly income when available; otherwise it falls back to monthly income divided by days in month.
  - Angular app-side backup snapshot writes call native `ExpenseWidgetPlugin.refresh()`, which redraws `ExpenseWidgetProvider` after Drive-backed changes such as debt-payment expenses update the local snapshot.
  - Current widget sizing uses three height tiers (`< 115dp` quick actions only, `115–149dp` standard 2-row insight + actions, `>= 150dp` roomy 2-row layout including the Circle row when active circles exist).
  - Width is horizontal-resizable; the optional `Shopping/Clothing` action is shown only when launcher-reported width is wide enough. `More` and `Credit` remain visible.
- Easy removal/hide path:
  - Disable/remove `ExpenseWidgetProvider` receiver and `ExpenseWidgetActivity` from `AndroidManifest.xml`.
  - Remove the `expense_widget*` resources and `WidgetExpense*` Java classes if deleting fully.

## Native Android Daily Streak Widget
- Android-only standalone home screen streak widget, modeled on Duolingo daily streaks; isolated to `Streak*` Java classes and `streak_widget*` resources and removable like the expense widget.
- Entry points:
  - `StreakWidgetProvider`: `AppWidgetProvider` rendering the flame/count/state UI; full layout `streak_widget` and short-height `streak_widget_compact` (launcher height <= 130dp). Tapping the widget opens `MainActivity`.
  - `StreakCalculator`: read-only local streak logic.
  - `StreakReminderScheduler` + `StreakReminderReceiver`: daily 20:00 streak-maintenance reminder.
  - `StreakWidgetPlugin` (Capacitor, name `StreakWidget`): `refresh/isAdded/isSupported/requestPin`.
- Streak rule: a local date "counts" when at least one expense is logged that day (not budget-based).
- `StreakCalculator.from()` builds the set of logged dates from `spenza_drive_backup_snapshot_v1` (`doc.expenses[].date`) plus current-email `spenza_widget_expense_queue_v1` entries, then derives:
  - `currentStreak`: consecutive logged days, counting back from today if logged else yesterday, so the streak stays alive until midnight.
  - `longestStreak`: longest historical run, also persisted/maxed into `spenza_streak_best_v1`.
  - `last7[]` and a 3-way `state`: ACTIVE (today logged), AT_RISK (alive but today not logged), BROKEN (no live streak).
- Reminder behavior:
  - `StreakReminderScheduler.scheduleDailyStreakReminder()` arms an AlarmManager exact alarm for 20:00 (falls back to inexact on Android 12+ `SecurityException`).
  - `StreakReminderReceiver` posts a "keep your streak alive" notification on the new `streak-reminders` channel only when `!todayComplete`, varies copy by streak>0 vs 0, repaints the widget, and re-arms for the next day.
  - Reminder is tied to widget presence: scheduled from `StreakWidgetProvider.onEnabled/onUpdate`, `MainActivity.onCreate`, and `BootReceiver` (all guarded by `hasStreakWidget()`), and cancelled in `StreakWidgetProvider.onDisabled`.
- Refresh: `ExpenseWidgetProvider.updateAll()` also calls `StreakWidgetProvider.updateAll()`, so existing app snapshot writes (via `ExpenseWidgetPlugin.refresh()`) and widget expense saves keep the streak widget current without an Angular change.
- Styling shares Spenza widget tokens (light + `values-night`) and reuses `expense_widget_background`; both widgets share a brand-badge header lockup (`widget_brand_badge`/`streak_brand_badge`).

## Native Android Widget Theming (palette + surface style)
- Both home-screen widgets reflect the app's selected `pf-palette` (violet/rose/azure/emerald/amber) and `pf-style` (glass/neumorphism/claymorphism/neobrutalism) from `ThemeService`, in light/dark — not just device dark/light.
- `WidgetTheme.from()` reads `pf-palette`/`pf-style` from `CapacitorStorage`, resolves palette primary/glow via `widget_pal_*` color resources (light/dark via qualifiers), and determines dark via `Configuration.uiMode`.
- `WidgetSurface.render()` draws the widget body as a software-Canvas Bitmap for each style (glass / neumorphism / claymorphism / neobrutalism) in the chosen palette, because RemoteViews XML drawables cannot do blur or per-palette gradients. `WidgetTheme.applySurface()` sizes it from the widget options (capped to 400px longest side for the Binder limit) and pushes it via `setImageViewBitmap` onto the `@id/widget_surface` ImageView.
- Each widget layout is a `FrameLayout` with a full-bleed `widget_surface` ImageView behind transparent content; the FrameLayout keeps `expense_widget_background` as a static fallback if bitmap rendering fails.
- Accents recolor at runtime: title → palette primary; CTA / expense brand badge → per-palette gradient drawable `widget_primary_grad_<palette>`. The streak flame and semantic state colors intentionally stay fixed.

## Native Android Spend Notification Prompts
- Android-only spend prompt detection is implemented with `SpendNotificationListenerService`.
- User access model:
  - The feature requires explicit Android notification-listener access for Spenza.
  - Spenza also stores its own opt-in toggle under `spenza_spend_notification_prompts_enabled_v1`.
  - Both the OS listener permission and Spenza toggle must be enabled before notifications are parsed.
- Bridge/UI:
  - `SpendNotificationAccessPlugin` exposes status, toggle persistence, and Android notification access settings to Angular.
  - `SpendNotificationAccessService` and Settings show Android-only status/controls.
- Runtime behavior:
  - Reads posted notification title/body/expanded lines locally on-device.
  - Also reads messaging-style notification extras and parses group-summary notifications, since some SMS/payment apps expose useful text only through those surfaces.
  - Uses `SpendNotificationClassifier` as a local deterministic classifier before amount extraction/prompting.
  - Classifier result types include expense transaction, income/refund, credit-card payment, card statement (figures handed to the app via `spenza_card_statement_detections_v1`, never prompted as a spend), balance/statement, payment request, failed/pending, security/OTP, app-update/system, and unknown.
  - Only high-confidence `EXPENSE_TRANSACTION` or `INCOME_OR_REFUND` classifications open the review sheet.
  - Ignores Spenza's own notifications, ongoing notifications, failed/pending/cancelled/request-only messages, OTP/security messages, and balance/reference amount contexts.
  - Parses likely debit/spend/payment/card/UPI/POS/ATM/NACH/AutoPay/fee notifications for amount hints, including common spend words such as `used`, `debited`, `spent`, `paid`, `purchase`, `withdrawn`, `charged`, `deducted`, `sent`, and `transferred`.
  - The Android listener requests rebind after disconnect on Android N+; Settings listener status detection accepts both long and short flattened component names.
  - Shows a private `spend-prompts` channel notification asking the user to review/log the detected amount.
  - Tapping an expense prompt opens `ExpenseWidgetActivity` with amount/comment prefilled, Expense selected, and `Miscellaneous` as the default category.
  - Tapping a credit/received prompt opens `ExpenseWidgetActivity` in the account-adjustment mode directly with amount/comment prefilled so the user can choose the target account.
  - No expense or account adjustment is saved until the user taps Save in the native sheet.
  - The notification body is not uploaded or passed to Gemini; only a local dedupe fingerprint is stored.

## Backup Modes
- `BackupModeService` owns mode/config state (`spenza-config.json` in Drive `appDataFolder`, mirrored in Capacitor Preferences; 60s config cache TTL).
- Modes:
  - `single`: private backup in Drive `appDataFolder`.
  - `family`: shared records sync via the Firestore **Family Ledger** (`families/{id}/ledger/{type:id}`, keyed by `spenza_firestore_family_id`); Drive stays a per-user backup (`appDataFolder`). Legacy Drive shared-folder (`Spenza Family` / `spenza_shared_file_id`) is deprecated and triggers a migration prompt.
- Roles: `owner` (Pro-gated), `partner` (free by design).
- Cached backup startup:
  - After the app has an authenticated local session and complete local backup mode config, the app hydrates `ExpenseStore` from `spenza_drive_backup_snapshot_v1` immediately (snapshots are scoped to the signed-in Google email), then refreshes Drive config/data in the background.
  - Silent web token refresh failures do not clear local signed-in state; explicit sign-out/reset clears auth state and account-scoped local cache.

## Authoritative Data Model
- Main backup file name: `spenza-backup.json` (in Drive `appDataFolder`).
- Backup document schema:
  - `version: '1.0'`, `lastUpdated: ISO datetime`
  - Optional account-balance arrays: `accounts`, `accountAdjustments`
  - Optional debt/EMI arrays: `debts`, `debtPayments`, `debtAdjustments`
  - `metadata`: `monthlyIncome`, `currency` (`'INR' | 'USD' | 'AED' | string`), optional `receiptFolderId`, `ownerUid`, `partnerUid`
  - `expenses: ExpenseEntry[]`, `limits: ExpenseLimit[]`
- Receipt storage: uploaded to private Drive `appDataFolder` (`date_entryId_safeName`); receipts are device-private and stripped from Family Ledger sync.

## Expense Business Model
- `ExpenseEntry`: `id` (UUID v4), `date` (local `YYYY-MM-DD`), `amount` (positive decimal), `type`, `limit` (snapshot at creation/update), `savings` (`limit - amount`, may be negative), `timestamp` (ISO), optional `comment`, `receipt`, `accountId`, `debtId`, `source` (`'manual' | 'widget' | 'notification-prompt' | 'debt-payment' | 'circle-settle'`), and family actor metadata (`createdBy*`/`updatedBy*`).
- Budget categories (`BudgetCategory`): `Needs`, `Wants`, `Savings`, `Growth`, `Buffer`.
- Default budget group totals follow 50/30/20: Needs 50%, Wants 30%, Savings + Growth 20% (Savings 12%, Growth 8%), Buffer 0% (15 predefined categories in `category-definitions.ts`, which is the single source of truth; see `ai/CODE_MAP.md` §6).

## Account Balances
- `AssetAccount` represents user-managed cash/bank/wallet/other balances; `AccountBalanceAdjustment` records manual balance corrections (which do not create expense entries and respect `allowOverdraft` when decreasing).
- **Derived balance model**: `AssetAccount.balance` is a recomputed cache (`initialBalance + accountAdjustments − linked expenses + cash-withdrawal debtAdjustments`) normalized at every load, merge, ledger-apply, and persist boundary (`derived-balance.util.ts`). Stored vs derived drift `>= 0.01` surfaces a reconciliation banner in Finances (`accept-derived` vs `keep-stored` posting an audited adjustment).
- Only one account can be default at a time. Deleting an account is blocked when any expense references its ID.
- Daily expense logging optionally links `ExpenseEntry.accountId` to an active account:
  - New expenses deduct from the selected account; split-bill saves deduct aggregate linked amounts atomically.
  - Editing reverses the old linked-account effect and applies the new one; deleting restores the balance.
  - Overdraft-blocked accounts reject balance-affecting saves before state is patched.
  - Expenses without `accountId` do not affect account balances.

## Debts And EMIs
- `DebtAccount` covers `credit-card`, `personal-loan`, `vehicle-loan`, `home-loan`, and `other`; `DebtPayment` records payments; `DebtAdjustment` records card `refund`, `cash-withdrawal`, `charge`, and `cashback`.
- Credit cards mirror the derived-balance model using an `openingOutstanding` anchor (`computeDerivedOutstandings`), with a per-card reconciliation banner on `|drift| >= 0.01`. Loans keep the mutable `remainingBalance` model.
- `Debt Payment` is a predefined visible expense category with `0%` default recommendation.
- `recordDebtPayment()` is the transaction boundary for EMI/debt/card payments: validates active debt, account, overpayment, and overdraft; creates a `Debt Payment` expense (`source: 'debt-payment'`), deducts the account, reduces `remainingBalance`, creates a `DebtPayment` audit record, marks non-card loans `paid` at zero (credit cards stay `active` at zero so they remain selectable), and persists.
- `updateDebtPayment()` and `deleteDebtPayment()` reverse and reapply those side effects atomically; generic Daily edit/delete remains blocked for `source: 'debt-payment'` entries (Daily edit/delete is allowed for credit-card purchases where `source !== 'debt-payment'`).

## Credit Card Cycle (2026-10-02 model)
- Engine: `core/utils/credit-card-cycle.ts` (pure). Three numbers per card that ALWAYS reconcile: **Total outstanding = Bill due + Unbilled spend**.
  - Total outstanding = `DebtAccount.remainingBalance` (record-derived, see Account Balances).
  - Statement amount = the BANK'S figure for the latest bill date. Bill due = statement amount − payments dated on/after `statement.paymentsFromStr`, capped at the total.
  - Unbilled spend = total − bill due. It is a difference, never a per-transaction date bucket, so bill-day spends, backdated entries, edits and overpayments can never fall between the two.
- The app never guesses a statement. On the bill date the cycle becomes **statement pending** and shows a live estimate (outstanding as of the end of the bill date). The truth arrives from: a bank message captured by the Android listener (`source: 'sms'`), a bank PDF (`'pdf'`), or the user (`'user'`). Legacy `source: 'derived'` snapshots are ignored.
- Statements are stored per bill date in `DebtAccount.statementHistory` (newest first, cap 36); `DebtAccount.statement` mirrors the newest for older builds. Helpers: `core/utils/credit-card-statement.ts`.
- `ExpenseStore.confirmCardStatement` is the only writer for the latest bill. Bank amount above everything recorded → audited `charge` adjustment for the gap. Total above bank bill + spends since the bill date → carried as unbilled, or (user choice) audited `refund` adjustment.
- Bill day and due day are required on the card form (legacy cards without a bill day have status `none`: whole outstanding treated as due).
- Paying a card bill is NOT an expense: the generated `Debt Payment` entry stays in `entries` (it debits the paying account) but `ExpenseStore.expenseEntries` excludes it and every spending view/total/budget reads that. Loan/EMI repayments remain expenses. The Android widget applies the same rule.
- UI: `<app-card-statement-prompt>` (app shell) is the statement dialog — opened from Finances, by a captured bank message needing review, or automatically from the day after a bill date for 7 days ("Not yet" snoozes to tomorrow). `<app-card-statements>` (Finances → Statements) shows each bill window, checks it against the bank's PDF on-device (pdfjs; nothing uploaded/stored) and exports CSV.
- Reminders (`core/utils/credit-card-reminders.ts`, native only): statement ask on bill date +1/+2/+3; due date −3/−2/−1 days at 09:00; due date at 06:00, 09:00, 12:00, 18:00; one overdue nudge; one generic next-cycle safety net. All due reminders exist only while Bill due > 0.

## State Management
- Central store: `ExpenseStore` in `core/services/expense-store.service.ts` (see `ai/CODE_MAP.md` §3 for signals and methods).
- User-facing save acknowledgments and guided errors use `UserFeedbackService` plus the root `ToastComponent`.
- Persistence:
  - Mutations call `markLocalChangeAndPersist()`, which writes a dirty local snapshot immediately (`writeDirtySnapshotNow`), queues `persistToDrive()` through `persistQueue` (`localRevision`/`persistedRevision` prevent stale duplicate writes), and fires `pushFamilyLedger()`.
- Remote refresh:
  - App polls Drive every 30s while visible/focused and authenticated.
  - `refreshFromDriveIfChanged()` compares Drive `modifiedTime` and skips when `syncStatus === 'syncing'` or `localRevision !== persistedRevision`.
- Error/event channels: `driveError$`, `budgetThresholdExceeded$`, `cardUtilizationCrossed$`, `noCcAccountForExpense$`, `widgetCircleExpensePending$`, `cardStatementAutoConfirmed$`.

## Google Drive API Architecture
- `GoogleDriveService` owns raw Drive REST calls.
- Uses `AuthService.ensureToken()` and manual `fetch()`.
- Adds no-cache headers and cache-busting query params for reads/metadata.
- Validates backup documents minimally:
  - `version` string.
  - `expenses` array.
  - `limits` array.
- Throws:
  - `DriveApiError` object for HTTP failures.
  - `DriveParseError` for invalid JSON/schema.
- Known Drive items for account deletion:
  - `spenza-backup.json`
  - `spenza-config.json`
  - `Spenza Family`
  - `Spenza Receipts`
- Receipt upload:
  - Multipart upload to chosen folder.
  - File name format: `${expenseDate}_${entryId}_${safeOriginalName}`.
  - Sanitizes unsafe filename chars.

## Google Sheets Status & Offline Behaviour
- Google Sheets import is removed: `GoogleSheetsService`, `SettingsComponent.onImportFromSheets()`, the `spreadsheets` OAuth scope (`SCOPE_VERSION = '9'`), and the IndexedDB `pf-pwa-db` / `offline-queue` no longer exist in the codebase.
- `SyncService` (`core/services/sync.service.ts`) is now only a reactive online/offline signal (`isOnline`) with a no-op `clearQueue()` stub kept for sign-out/clear call sites.
- The only remaining Sheets artifact in app code is `ExpenseStore.importFromSheets()` (plus unused `settings.import.*` i18n keys and an HTML comment in `index.html`). Do not reactivate Sheets as persistence.
- Active offline durability relies on Capacitor Preferences (`spenza_drive_backup_snapshot_v1`, `spenza_widget_expense_queue_v1`), Firestore `persistentLocalCache` (`getSharedFirestore()`), and IndexedDB `spenza-daily-draft` for unsaved Daily drafts/receipts.

## Notifications
- Push notification stack:
  - `NotificationService` wraps permission/enabled state and FCM registration.
  - `FcmService` registers native/web FCM tokens with Firebase Functions (`registerToken`, `unregisterToken`) into Firestore collection `users`.
  - User records include `fcmToken`, `ownerUid`, `platform`, `timezone`, `enabled`, registration/update timestamps, and reminder slot metadata.
- Local notification stack:
  - `LocalNotificationService` initializes through `APP_INITIALIZER` (checks permission, never requests on startup).
  - Schedules daily reminder, monthly nudge (next 28th at 09:00), immediate budget warnings (1 h dedupe), credit-card utilization alerts (30%/80%, 6 h dedupe), credit-card bill/due ladder, and salary fallback reminder (20:00 on `salaryDay`, 5-day grace).
- Notification preferences stored under `notification_preferences` (`DEFAULT_NOTIFICATION_PREFERENCES`).
- Firebase reminder scheduler (`sendScheduledReminders`):
  - Runs every minute. The claim is one write with a `lastUpdateTime` precondition (no re-read), so overlapping runs send one push; daily delivery is at-most-once (one push per local day). Dead FCM tokens are pruned (doc deleted).
  - Cost rule: a free user must not add Firestore reads. A doc leaves the daily query after each run (due time moved forward or cleared), so each device is read about once a day. Never add a scan of all users.

## AI And Receipt Extraction
- AI settings:
  - `AiSettingsService` supports `provider: 'hosted' | 'user-key' | 'disabled'`.
  - Default provider is `'hosted'` — all users get AI out of the box, no key required.
  - `normalize()` maps unknown/legacy values to `'hosted'`. Only explicit `'user-key'` or `'disabled'` are preserved.
  - `isHosted()` returns true when provider is `'hosted'`.
  - `isDisabled()` returns true only when provider is explicitly `'disabled'`.
  - User-supplied Gemini API key is stored locally in Capacitor Preferences and optionally synced inside Drive config `aiSettings`. Only relevant in `'user-key'` mode.
  - Changing AI settings clears insight cache and usage counters.
- Hosted AI tier (all users, no key needed):
  - Text tasks (insights, voice): Firebase Function uses server-side `GROQ_API_KEY` env var (Llama 3.3 70B via Groq).
  - Receipt extraction: Firebase Function uses server-side `GEMINI_API_KEY` env var (multimodal requires Gemini).
  - User-key mode overrides hosted: when `X-Gemini-Api-Key` header is present, Firebase Functions use user's Gemini key instead.
- Weekly insights:
  - `DashboardComponent` always has deterministic local insight sections.
  - `AiInsightService` calls `${firebaseFunctionsUrl}/generateInsights`. No key header in hosted mode.
  - Max AI calls per day (total): 5. Per locale: 2.
  - Cache TTL: 12 hours.
  - Stale cache TTL: 7 days.
  - Meaningful-change gates avoid repeated calls.
  - Firebase function model candidates (user-key Gemini path):
    - env `GEMINI_MODEL` first if set.
    - `gemini-2.5-flash-lite`, `gemini-2.0-flash-lite`, `gemini-2.5-flash`, `gemini-2.0-flash`
  - Hosted path uses Groq `llama-3.3-70b-versatile`; response includes `provider: 'groq'`.
- Receipt extraction:
  - `AiReceiptExtractionService` first tries AI (hosted or user-key) when not disabled and file <= 5MB.
  - Falls back to `ReceiptExtractionService` local OCR/PDF extraction.
  - `ReceiptExtractionSessionService` owns the active selected receipt, extraction status/result/error/source, and cancellation token.
  - Receipt extraction session state is root-scoped so AI/OCR work survives Daily route/component teardown.
  - `DailyExpenseComponent` attaches to the root receipt session and auto-applies completed extraction results when the Daily page is active again.
  - Firebase `extractReceipt` rejects base64 payloads over 7,000,000 chars.
  - Local OCR scans up to 3 PDF pages and stores image-converted PDFs only when <= 4 pages.
  - OCR uses amount scoring, multilingual category keywords, line item extraction, date parsing, and merchant/comment fallback.
  - Drive receipt uploads are compressed after extraction, at save time (receipts and circle bills are stored as images only — raw PDFs are never uploaded):
    - Image receipts use `compressBillImage` (`core/utils/bill-image.ts`): max edge 1000 px, target 200 KB, hard cap 700 KB (WebP with JPEG fallback).
    - PDF receipts converted via `ReceiptExtractionService.convertPdfToCompressedImage` target `<= 120 KB` JPEG (up to 4 pages); PDF conversion failure fails the upload.
    - Extraction uses the selected/edited file before upload compression so OCR/AI quality is not reduced.

## UI Architecture
- Components are standalone and usually inline-template in `.component.ts`.
- Shared components:
  - `AppShellComponent`: layout shell.
  - `BottomNavComponent`: navigation.
  - `SectionCardComponent`: common content section container.
  - `CategoryIconComponent`: category visual identity using `CATEGORY_DEFS`.
  - `ProgressRingComponent`, `SparklineComponent`, `ChartBaseComponent`.
  - `ThemedSelectComponent`: app-wide themed dropdown control with reactive-form and direct value binding support.
  - `ModalComponent`, `ToastComponent`, `OfflineBannerComponent`, form primitives.
- Styling conventions:
  - Tailwind utilities.
  - Design tokens in `src/styles.css`.
  - `.glass-card`, `.gradient-primary`, `.gradient-text`, `.shadow-glow` utilities.
  - Light theme is colorful; dark theme is glassmorphism.
  - Use CSS variables for semantic and category colors.
- Icons:
  - Register Lucide icons per standalone component with `LUCIDE_ICONS` provider.
- i18n:
  - `I18nService` loads JSON dictionaries from `/assets/i18n/{lang}.json`.
  - Built-in fallback map covers critical strings.
  - Supported languages: English, Tamil, Hindi.
  - Voice recognition language follows selected app language.
- Currency:
  - Supported currencies: INR, USD, AED.
  - Currency preference stored under `spenza_currency`.
  - `CurrencyService.format()` wraps `Intl.NumberFormat`.

## Core Flows
- Startup:
  - Root app starts loading timeout of 30s.
  - Waits for auth session restore and backup-mode local cache.
  - If unauthenticated, leaves app ready and guards route to auth.
  - If web token is needed, navigates to `/auth/callback`.
  - Loads Drive config with retries.
  - Routes to mode/family setup if incomplete.
  - Loads active Drive backup.
  - Starts Drive polling.
- New user:
  - Sign in from `/auth/callback`.
  - Load/create Drive config.
  - If mode is null, route to `/mode-select`.
  - Single mode sets config mode then returns to auth callback/bootstrap.
  - Family mode routes to `/family-setup`.
- Family owner setup (`FamilySetupComponent`):
  - Pro-gated; calls `createFamily` and `createFamilyInvite` Firebase Functions to mint a 24-hour 8-character invite code, stores `firestoreFamilyId` and role `'owner'`, and starts `FamilySyncService`.
- Family partner setup (`FamilySetupComponent`):
  - Free by design; redeems the 8-character invite code via `redeemFamilyInvite`, stores `firestoreFamilyId` and role `'partner'`, and starts `FamilySyncService`.
- Daily expense:
  - User selects/enters category, amount, date, comment, optional receipt.
  - Supports backdated expenses.
  - Supports edit/delete.
  - Supports receipt upload and OCR/AI smart fill.
  - Receipt extraction continues if the user navigates away from Daily and reattaches when they return, as long as the app process/browser session remains alive.
  - Supports splitting receipt line items into multiple entries.
  - Adds actor metadata from family role/email.
  - Store persists to Drive.
- Limits:
  - User sets monthly income.
  - User adjusts predefined and custom category percentages.
  - Total allocation must be ~100%.
  - Savings/Growth below 20% triggers warning modal before save.
  - Save writes `limits` and `monthlyIncome` to Drive via store.
- Dashboard:
  - Computes today/week/month forecast.
  - Shows deterministic insights with optional Gemini replacement.
  - Shows family activity timeline from actor metadata.
  - Builds Chart.js datasets from store state.
- Monthly:
  - Shows selected-month totals, budget allocation, category details, trend/sparkline data.
  - Month navigation prevents moving beyond current month.
- Settings:
  - Theme, palette, design style, language, currency.
  - AI provider & key management.
  - Backup/family status, invite generation, leave/dissolve family, and mode switching.
  - Sync & sign-in diagnostics log.
  - Push/local notification, salary reminder, and Android spend-prompt preferences.
  - Local `spenza-backup` JSON export and restore into active Drive backup.
  - Clear local cache and delete Spenza account data from Drive and local device.

## Error Handling Patterns
- Drive/GAPI errors are converted to typed-ish objects with `status`, `message`, `operation`.
- `driveError$` is the central channel for Drive bootstrap/persistence errors.
- Root app maps Drive errors to user-friendly loading messages:
  - 403 -> access denied.
  - 404 -> backup file not found.
  - Network/fetch -> network error.
  - Default -> couldn't load data.
- Family-specific 403/404 errors are logged and handled by toast path.
- Many services catch noncritical errors, log warnings, and keep app usable.
- Firebase Functions handle CORS, method checks, and Bearer ID token verification.
- AI services return `null`/fallback instead of hard-failing UI.

## Performance And Consistency Optimizations
- Standalone lazy routes reduce initial route code.
- Angular service worker enabled in production.
- Drive writes are serialized to avoid overlapping writes.
- Drive reads use `modifiedTime` polling to avoid reloading unchanged backups.
- Google config load is cached for 60s.
- AI weekly insights are cached and daily-call limited.
- OCR downsizes/enhances images and caps PDF pages/pixels.
- Chart colors resolve CSS variables at runtime because canvas cannot read CSS vars directly.

## MCP Server (read-only Claude connector)
- Function `mcp` (`functions/src/mcp/`), one router for `/mcp`, `/oauth/*` and `/.well-known/oauth-*`, exposed on spenza.site through Hosting rewrites (ngsw navigationUrls exclude these paths so the service worker never serves index.html for them).
- Read-only by construction; Pro only. Data source: Drive `appDataFolder/spenza-backup.json` (single) or `families/{id}/ledger` (family). Balances/card outstandings healed with derived-balance utils, as the store does.
- OAuth: own authorization server (DCR, PKCE S256, refresh rotation) delegating identity to Google (web client, `drive.appdata`, offline). Server-only collections: `mcpClients`, `mcpAuthRequests`, `mcpAuthCodes`, `mcpTokens` (hashed), `mcpGrants/{uid}` (Google refresh token).
- Shared maths: `functions/src/spenza-core/` is a GENERATED copy of pure app models/utils — edit the app files, never the copy; `npm run build` in functions re-syncs.

## Known Architectural Risks
- `DailyExpenseComponent`, `SettingsComponent`, `ExpenseStore`, and `FinancesComponent` are very large and mix UI, orchestration, and business logic.
- `ExpenseStore.importFromSheets()` and unused `settings.import.*` i18n keys remain after Sheets removal; avoid reactivating Sheets as primary persistence.
- Some UI strings remain hardcoded in English despite i18n infrastructure.
- `SettingsComponent` has disabled/commented file-rotation UI plus live rotation methods; treat as legacy/stub unless explicitly revived.
- `firebase.config.ts` holds public Firebase web/VAPID config; private Firebase Admin credentials and secrets belong only in Firebase Functions secrets/env.

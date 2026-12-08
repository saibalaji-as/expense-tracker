# Spenza — Code Map (AI navigation memory)

> **Purpose.** This file exists so an AI assistant (or a new engineer) can locate the exact
> file and symbol to change *before* reading any source. It is a lookup index, not a tutorial.
> Read `ai/PROJECT_CONTEXT.md` for stable architecture/product decisions, `ai/CURRENT_STATE.md`
> for open work, `APPLICATION_GUIDE.md` for the human-readable product guide.
>
> **Rule of use:** find the symbol anchor here → confirm with `grep -n` → open only that region → change.
>
> Last full sweep: 2026-09-02 (line-number anchors replaced with symbols on 2026-11-29).

---

## 0. Orientation in 30 seconds

| Question | Answer |
|---|---|
| Where is the app? | `personal-finance-pwa/` (repo root also holds `ai/`, `docs/`, `tech-stack-docs/`, `netlify.toml`) |
| Framework | Angular 21, **standalone components, zoneless, signals**, hash routing |
| State | ONE store: `src/app/core/services/expense-store.service.ts` (`@ngrx/signals` `ExpenseStore = signalStore(...)`) |
| Source of truth | **Google Drive JSON** (`spenza-backup.json`) + **Firestore** (family ledger, circles, subscription, reminders, FCM) |
| Backend | Firebase Functions in `personal-finance-pwa/functions/` (Node 22, 32 exports) |
| Native | Capacitor Android in `personal-finance-pwa/android/` (custom plugins, 2 home-screen widgets) |
| Auth | `auth.service.ts` — the ONLY owner of Google token + Firebase Auth state |
| Money rules | Category table in `core/models/category-definitions.ts`; settlement maths in `core/utils/circle-settlement.ts`; card maths in `core/utils/credit-card-*.ts` |

**Three golden rules**
1. Never call `getFirestore()` directly — always `getSharedFirestore()` from `core/services/firestore-db.ts`. A stray call downgrades the whole app to a memory-only cache and breaks offline family writes.
2. Never mutate `ExpenseStore` state outside the store. All writes go through store methods so `markLocalChangeAndPersist()` runs.
3. Never rename a storage key in the DO-NOT-RENAME set (§7) — native Java reads them.

---

## 1. Route → component → guard map

`src/app/app.routes.ts` — all routes are lazy `loadComponent`.

| Route | Component file | Guards | Notes |
|---|---|---|---|
| `/` | `features/welcome/welcome.component.ts` | none (public) | Landing page; signed-in users self-redirect to `/daily` |
| `/daily` | `features/daily-expense/daily-expense.component.ts` | auth, setup | + income gate |
| `/monthly` | `features/monthly-expense/monthly-expense.component.ts` | auth, setup | + income gate |
| `/limits` | `features/expense-limit/expense-limit.component.ts` | auth, setup | income-setup target |
| `/finances` | `features/finances/finances.component.ts` | auth, setup, **subscription** (`data.requiresPro: true`) | Pro route |
| `/dashboard` | `features/dashboard/dashboard.component.ts` | auth, setup | + income gate |
| `/settings` | `features/settings/settings.component.ts` | auth, setup | |
| `/splits` | `features/splits/splits-list.component.ts` | auth, setup | |
| `/splits/:id` | `features/splits/circle-detail.component.ts` | auth, setup | |
| `/join/:code` | `features/splits/join-circle.component.ts` | **public** | parks code, bounces to auth |
| `/reminders` | `features/reminders/reminder-list.component.ts` | auth, setup | |
| `/reminders/:id` | `features/reminders/reminder-form.component.ts` | auth, setup | |
| `/notifications` | `features/notifications/notifications.component.ts` | auth, setup | |
| `/mode-select` | `features/mode-selection/mode-selection.component.ts` | auth, setup | |
| `/family-setup` | `features/family-setup/family-setup.component.ts` | auth, setup | |
| `/subscribe` | `features/subscribe/subscribe.component.ts` | `webOnlyGuard` (native → `/settings`) | public on web |
| `/auth/callback` | `features/auth/auth-callback.component.ts` | **public** | |
| `/privacy`, `/terms` | `features/privacy\|terms/*.component.ts` | **public** | |
| `**` | → `/daily` | | |

**Add a route:** `app.routes.ts` + `shared/components/bottom-nav/bottom-nav.component.ts` / `shared/components/app-shell/app-shell.component.ts` (if it needs a tab).
**Change the income gate:** `core/guards/setup-income-gate.ts` (`INCOME_GATED_ROUTES = {/daily,/monthly,/dashboard}`).
**Change Pro gating on a route:** add `canActivate: [subscriptionGuard], data: { requiresPro: true }`.

---

### 1b. Screen anchors (symbols to seek)

| Screen | File | Key symbols |
|---|---|---|
| **Daily** | `features/daily-expense/daily-expense.component.ts` | `form` · `categoryDefs` · `visibleCategories` · `dailyBudget` · `calculateDailyLimit` · `prepareReceiptFile` · `applyReceiptExtraction` · `rotateReceiptEditor` / `applyReceiptEditor` · `tryUploadSelectedReceipt` · `splitBillMode` / `splitBillValid` · `onSubmit` · `createEntry` · `createSplitEntries` · `updateEntry` · `#executeDeleteEntry` · `startVoiceRecording` · `canManageEntry` · `activityActor` |
| **Settings** | `features/settings/settings.component.ts` | `themeOptions` / `styleOptions` / `paletteOptions` · `onAiProviderChange` / `onSaveAiKeys` · `onNotificationToggle` · `onDailyReminderToggle` · `salaryDayOptions` / `onSalaryReminderToggle` · `onBudgetWarningsToggle` · `onSpendPromptToggle` · `onExportBackupJson` · `parseBackupDocument` · `onClearConfirmed` · `openDeleteAccountWarning` / `executeDeleteAccount` · `onSwitchBackupMode` / `onSwitchModeConfirmed` · `onGenerateInvite` · `onLeaveFamily` / `onLeaveFamilyConfirmed` · legal links in template |
| **Finances** | `features/finances/finances.component.ts` | **layout:** `sectionTabs` · `showSection` · collapsible rows `data-testid="finance-{account,card,debt}-item"` (`toggleExpanded`; keys `account:<id>` / `debt:<id>`) · `historyPreview` · forms `accountForm` / `debtForm` / `cardForm` / `paymentForm` / `cardAdjustmentForm` · `saveAccount` · `saveDebt` · `saveCreditCard` · `startDebtPayment` / `saveDebtPayment` · `startAdjustment` / `saveAdjustment` · `startCardAdjustment` / `saveCardAdjustment` · `refundMatchCandidates` · `openStatement` · `resolveDiscrepancy` / `resolveCardDiscrepancy` |
| **Dashboard** | `features/dashboard/dashboard.component.ts` | quick stats (`sumEntries`) · `hasNetWorthData` · `weeklyInsightSummary` · `monthlyForecast` · `localInsightSections` · AI payload builders (`aiInsightPayload`, `budgetUsage`, `budgetIntent`) · AI flow (`onGenerateAiInsights`, `refreshAiInsights`, `scrollToGeminiInsights`) · `categoryLimitWarnings` · charts (`computeYtdDailyData`, `computeMonthlyTypeBreakdown`, `computeSixMonthComparison`, `computeBudgetRuleChartData`) · `#openNativeSubscribePage` |
| **Monthly** | `features/monthly-expense/monthly-expense.component.ts` | `totalSpent` / `totalLimit` / `netSavings` · `spentTrend` / `savingsTrend` · `donutChartData` / `donutLegend` · `navigateToMonthOffset` · `getSpentForCat` / `getLimitForCat` / `getPct` / `isOver` · sparklines (`getSparklineData` / `getTotalSpendingSparklineData` / `getSavingsSparklineData`) |
| **Limits** | `features/expense-limit/expense-limit.component.ts` | `form` · `isAllocationBalanced` · `recalculateAmounts` · `updateRunningTotal` · `getSavingsPercentage` · `onSave` · `#populateFromStore` · `executeSave` |
| **Circle detail** | `features/splits/circle-detail.component.ts` | `tabs` · `balances` / `familyBalances` / `transfers` · `formAmount` / `saveExpense` · `#uploadBill` · `addMember` / `removeMember` / `saveMemberName` / `assignFamily` · `settleCircle` · `shareSummary` |
| **Splits list** | `features/splits/splits-list.component.ts` | `ngOnInit` (pending-join resume) · `joinCode` · `memberChips` (cap 19) · `createCircle` |
| **Join circle** | `features/splits/join-circle.component.ts` | `ngOnInit` (auth-park + error mapping) · `preview` / `selectedSeat` / `join` |
| **Welcome** (public) | `features/welcome/welcome.component.ts` | landing styles `:host` · `features` · `freeFeatures` / `proFeatures` · `faqs` · **Google data-use disclosure** (`scrollTo('data-use')`) · `ngOnInit` (reveal/count-up) · `scrollTo` |
| **Auth callback** | `features/auth/auth-callback.component.ts` | **`onSignIn`** (post-login routing + `MissingDriveScopeError` / 403 mapping) · `resetAccountScopedLocalState` · `feed` / `pool` |
| **Notifications inbox** | `features/notifications/notifications.component.ts` | `commentSuggestions` · `openLog` / `openEdit` / `historyAction` (template/handlers) · `applyVoiceExpense` · `saveLog` · `commitLocally` (waits for local durability, claims inbox item same tick, restores on failure) · `saveExpense` · `updateExpense` · `saveIncome` · `saveCcPayment` (**caps at outstanding**) · `updateCcPayment` |
| **Reminder form** | `features/reminders/reminder-form.component.ts` | Pro gate `setType` + `applyVoiceTranscript` AI downgrade · `form` · `canSave` · `searchLocation` (Nominatim) · `#initMap` / `#reverseGeocodeName` · `save` |
| **Reminder list** | `features/reminders/reminder-list.component.ts` | `activeTab` · `complete` · `remove` |
| **Family setup** | `features/family-setup/family-setup.component.ts` | **owner Pro gate** (`step` `'owner-paywall'`) · `onGoToPro` · `onCopyCode` · `onPartnerJoin` · `#createInviteAndFinish` |
| **Mode selection** | `features/mode-selection/mode-selection.component.ts` | `ngOnInit` (re-entry guard) · `onSelectSingle` · **family Pro gate** `onSelectFamily` (does *not* set mode — family-setup does) |
| **Subscribe** | `features/subscribe/subscribe.component.ts` | `plans` from `PRICING_PLANS` (`payment.service.ts`) · `ngOnInit` (handoff redeem + `isUpgradeMode`) · `restore` · `pay` |

---

## 2. Startup sequence — `src/app/app.ts`

Constants: `LOADING_TIMEOUT_MS = 30000` · `DRIVE_POLL_INTERVAL_MS = 30000` · `BOOTSTRAP_RETRY_DELAYS_MS = [750, 2000]`

| Step | Symbol | What |
|---|---|---|
| `ngOnInit` | `ngOnInit` | watchdog, diagnostics, `driveError$` subscription, visibility/focus/online/resume listeners, native taps, `bootstrapData()` |
| `bootstrapData` | `bootstrapData` | the real boot |
| ↳ await session + backup-mode cache | `authService.sessionRestored` / `backupModeService.initialized` | `Promise.all([...])` |
| ↳ start subscription listener | `subscriptionService.startListening` | must run before any guard fires |
| ↳ silent token renewal (native, **not awaited**) | `authService.getTokenSilent()` | biggest startup-latency fix; handed to background bootstrap |
| ↳ **fast path**: cached startup | `tryLoadCachedStartupData` | render from `spenza_drive_backup_snapshot_v1`, then `bootstrapDriveInBackground()` |
| ↳ interactive token needed | `authService.ensureToken` | → `/auth/callback` unless on a public page (`isPublicPage`) |
| ↳ load Drive config (retried) | `backupModeService.loadFromDrive` | 403 ⇒ `clearToken()` + `/auth/callback` (re-auth, **not** new-user flow) |
| ↳ mode routing | `backupModeService.getMode` | `null` → `/mode-select`; family w/o ids → `/family-setup` |
| ↳ owner Pro gate | `subscriptionService.isPro` | family **owners** only; partners are free by design |
| ↳ load Drive backup | `expenseStore.loadFromDrive` | |
| ↳ family sync + poll + redirect | `tryStartFamilySync` / `startDrivePollLoop` / `redirectAfterDataAvailable` | |
| `bootstrapDriveInBackground` | `bootstrapDriveInBackground` | cached fast-path continuation; family sync started in `finally` regardless |
| `withBootstrapRetries` | `withBootstrapRetries` | 3 attempts, 750/2000 ms (`BOOTSTRAP_RETRY_DELAYS_MS`); **bails on 403** |
| `redirectAfterDataAvailable` | `redirectAfterDataAvailable` | income gate + native cold-start `/` → `/daily` |
| `tryStartFamilySync` | `tryStartFamilySync` | restarts if "connected but stale >2 min" |
| `startDrivePollLoop` | `startDrivePollLoop` | 30 s, only with a `driveFileId` |
| `resumeHandler` | `resumeHandler` | **200 ms debounce** across visibility+focus+resume (3 concurrent `ensureToken()` = 3 Google pickers) |
| `mapDriveErrorToMessage` | `mapDriveErrorToMessage` | 401/403/404/network copy |

**Change startup timeout** → `LOADING_TIMEOUT_MS`. **Change poll interval** → `DRIVE_POLL_INTERVAL_MS`. **Change what a 403 does at boot** → `bootstrapData` (`driveError` / 403 branch).

---

## 3. The store — `core/services/expense-store.service.ts`

The single largest and most important file. Everything money-related flows through it.

### Module-level exports
- Storage key constants: `LOCAL_BACKUP_CACHE_KEY`, `WIDGET_EXPENSE_QUEUE_KEY`, `PENDING_CC_SELECTION_KEY`, `PENDING_DELETES_KEY`, `PENDING_VERIFY_KEY`, `BALANCE_RECONCILIATION_KEY`, `CARD_RECONCILIATION_KEY`, `CARD_STATEMENT_DETECTIONS_KEY`
- Interfaces/types: `LocalBackupSnapshot`, `WidgetExpenseQueueItem`, `WidgetCircleExpensePush`, `ExpenseState`
- Subjects: `driveError$` (`Subject`), `noCcAccountForExpense$` (`Subject`), `widgetCircleExpensePending$` (`ReplaySubject(100)`), `cardStatementAutoConfirmed$` (`Subject`)
- Store definition: `ExpenseStore = signalStore(...)`, `withState`, `withComputed`, `withMethods`

### State (`ExpenseState`)
`entries` · `limits` · `accounts` · `accountAdjustments` · `debts` · `debtPayments` · `debtAdjustments` · `monthlyIncome` · `selectedMonth` (`YYYY-MM`) · `syncStatus` (`idle|syncing|error`) · `isOffline` · `driveFileId` · `receiptFolderId` · `lastKnownDriveModifiedTime` · `pendingSyncIds` (drives the "Syncing" chip) · `pendingCcExpenses` · `balanceDiscrepancies` · `cardOutstandingDiscrepancies` · `cardStatementDetections`

### Computed signals
`expenseEntries` (`expenseOnlyEntries`) · `todayEntries` · `selectedMonthEntries` · `limitMap` · `budgetRuleSummary` (uncategorised falls back to `Buffer`) · `activeAccounts` · `defaultAccount` · `totalAssets` · `activeDebts` · `totalLiabilities` · `netWorth` · `activeDebtCount` · `nextDebtDue`

### Closure state (the concurrency machinery)
`localRevision` · `persistedRevision` · `persistQueue` · `syncDriveDebounceTimer` · `backgroundFlushTimer` · `backgroundFlushAttempts` · `BG_FLUSH_BASE_MS = 5000` · `BG_FLUSH_MAX_MS = 5 * 60 * 1000` · `applyingRemote` · `familyPushPending` · `ledgerReconcileTimer` · `pendingDeletes` Set · `pendingVerify` Set · `widgetFlushInFlight`

### Methods by concern
- **Entries** — `addEntry` · `addEntries` · `updateEntry` · `deleteEntry` · `setSelectedMonth` · `setLimitsAndIncome` · `importFromSheets` · `restoreFromBackupDocument`
- **Accounts** — `addAccount` · `updateAccount` · `setDefaultAccount` · `adjustAccountBalance` · `deleteAccount` · `reconcileAccountBalance`
- **Debts / cards** — `addDebt` · `updateDebt` · `deleteDebt` · `recordDebtPayment` · `updateDebtPayment` · `deleteDebtPayment` · `recordDebtAdjustment` · `reconcileCardOutstanding`
- **Statements** — `confirmCardStatement` · `saveStatementPdfCheck` · `resolveCardStatementDetection` · `processCardStatementDetections` (helpers `cardRecords`, `processStatementDetectionsInner`, `normalizeStatementDetection`) · computed `expenseEntries` (entries minus card bill payments — use it for every spending view)
- **Persistence** — `loadFromDrive` · `persistToDrive` · `refreshFromDriveIfChanged` · `loadFromLocalCache` · `flushPendingChanges` · `hasUnsyncedChanges` · `clearLocalData` · `clearLocalBackupCache` · `patchDriveFileId` · `patchReceiptFolderId`
- **Family sync** — `pushFamilyStateNow` · (private) `pushFamilyLedger` · `markLocalChangeAndPersist` · `mergeBackupDocumentForFamily` · `ledgerStateView` · `clearAckedDeleteFlags` · delete flags (`loadPendingDeletes` / `persistPendingDeletes` / `flagPendingDelete`) · verify flags (`loadPendingVerify` / `persistPendingVerify` / `flagPendingVerify` / `resolvePendingVerify`)
- **Local durability** — `writeSnapshotForRevision` (serialized by revision via `snapshotWriteChain`; clean write skipped if newer local change) · `writeDirtySnapshotNow` (called by `markLocalChangeAndPersist`, NOT queued behind Drive) · `whenLocallySaved`
- **Widget bridge** — `flushPendingWidgetExpenses` (`flushPendingWidgetExpensesInner`) · `listenForWidgetExpenses` · `normalizeWidgetQueueItem` · `resolvePendingCcExpense`
- **Reconciliation** — `derivedRecordsFromDoc` · `normalizeAccountBalances` · `captureBalanceDiscrepancies` · `clearBalanceDiscrepancy` · `derivedOutstandingRecordsFromDoc` · `normalizeCardOutstandings` · `captureCardDiscrepancies` · `clearCardDiscrepancy`
- **Delta helpers** — `roundMoney` · `activityActor` · `addAccountDelta` · `accountDeltasForAddedEntries` · `accountDeltasForEntryUpdate` · `accountDeltasForDeletedEntry` · `applyAccountDeltas` · `debtChargesForAddedEntries` · `applyDebtCharges` · `addDebtDelta` · `debtDeltasForEntryUpdate` · `debtDeltasForDeletedEntry` · `applyDebtDeltas`
- **Doc helpers** — `buildBackupDocument` (self-heals balances via `normalizeAccountBalances` and card outstandings via `normalizeCardOutstandings`) · `isBackupDocument` · `readLocalBackupSnapshot` · `snapshotMatchesActiveMode` · `writeLocalBackupSnapshot` · `refreshNativeExpenseWidget` · `preserveCachedFinanceArrays` · `dedupeExpensesById` · `applyBackupDocument` · `flushDirtyLocalSnapshot` · `scheduleBackgroundFlush` · `onSyncSucceeded`

### Write path (memorise this)
```
UI method → store method
  → validate ALL deltas first (applyAccountDeltas throws BEFORE any mutation)
  → patchState
  → markLocalChangeAndPersist()
       localRevision += 1
       ├─ writeDirtySnapshotNow() (immediate durable local snapshot)
       ├─ persistToDrive()
       │    persistQueue chain (serialised)
       │    coalesce: persistedRevision >= revisionRequested → return
       │    buildBackupDocument()
       │    snapshot idsBeingPersisted
       │    writeSnapshotForRevision(..., dirty=true)  ← durable BEFORE network
       │    googleDriveService.writeBackupFile()
       │    persistedRevision = max(...) ; clear only those ids
       │    writeSnapshotForRevision(..., dirty=false) ; onSyncSucceeded()
       └─ pushFamilyLedger() (fire-and-forget)
            primeNow → resolvePendingVerify → diffLedgerState → commitRecords
            familyPushPending cleared only on SERVER ACK
```
A Drive failure is **never** thrown to the caller (local data is already durable). Errors branch inside `persistToDrive()` — 401 ⇒ clearToken + silent refresh (`getTokenSilent`); transient (0/408/429/5xx) ⇒ `syncing` + `scheduleBackgroundFlush`; 403/404 ⇒ `error` + `driveError$`.

### Read path
`loadFromLocalCache` (cold start <500 ms; dirty snapshot ⇒ `localRevision = 1` and immediate `persistToDrive`) → `loadFromDrive` (dirty-local wins first via `flushDirtyLocalSnapshot`; family-Drive branch; null-file guard against the OAuth-client-change wipe) → `applyBackupDocument` (heal → merge → dedupe → normalize → `localRevision = persistedRevision = 0`) → `refreshFromDriveIfChanged` (**race guard** — never runs while `syncStatus === 'syncing'` or `localRevision !== persistedRevision`).

Incoming family ledger: `familySyncService.changes$` subscription → `applyingRemote = true` → `applyLedgerChanges` → debounced 2000 ms `persistToDrive` (`syncDriveDebounceTimer`) → debounced 3000 ms structural reconcile (`ledgerReconcileTimer` → `pushFamilyLedger`).

### Race/conflict defences (all of them, in one place)
`persistQueue` serialisation · revision coalescing · `idsBeingPersisted` snapshot · durable-local-before-network (`writeSnapshotForRevision` / `writeDirtySnapshotNow`) · unsynced guard on `refreshFromDriveIfChanged` · `applyingRemote` echo guard · persisted delete flags (`flagPendingDelete` set **before** mutation in `deleteAccount`, `deleteDebt`, `deleteDebtPayment`, `deleteEntry`) · persisted verify flags (`flagPendingVerify` / `resolvePendingVerify`) for widget-synced records · `widgetFlushInFlight` single-flight · `dedupeExpensesById` heal · family Drive reads **merge** (`mergeBackupDocumentForFamily`), never replace.

### Subjects & effects registered at construction
`loadPendingDeletes()` · `familySyncService.changes$` · `familySyncService.dissolution$` (→ `stopListening`, `clearFamilyState`, `setMode('single')`) · card-utilisation effect (`utilizationSnapshot`) · native reminder/salary effect (1500 ms debounce → `scheduleCreditCardDueReminders`, `scheduleSalaryReminder`) · widget listener (`listenForWidgetExpenses` + `processStatementDetections`).
Emits: `driveError$` · `noCcAccountForExpense$` · `widgetCircleExpensePending$` · `budgetThresholdExceeded$` · `cardUtilizationCrossed$` · `cardStatementAutoConfirmed$`.

### Store invariants (do not break these)
- **Overdraft** — `applyAccountDeltas` validates every delta before mutating; missing/archived account throws; `!allowOverdraft && nextBalance < 0` throws. Re-enforced in `adjustAccountBalance` and per-item in `flushPendingWidgetExpensesInner` (item is **re-queued, never dropped**).
- **Money** — `roundMoney` 2 dp on every balance/outstanding write.
- **Card charges** — only `debtId && source !== 'debt-payment'` counts (`debtChargesForAddedEntries` / `addDebtDelta`). Positive nets require an active credit card (`applyDebtCharges` / `applyDebtDeltas`); negative nets (reversals) always honoured, clamped at 0.
- **Derived balances** — `AssetAccount.balance` is a **cache**. Regenerated at every boundary: `loadFromLocalCache`, `applyBackupDocument`, `familySyncService.changes$`, `buildBackupDocument`. `updatedAt` deliberately not bumped.
- **Card anchor** — cards without `openingOutstanding` get it back-solved once (`normalizeCardOutstandings`); `updateDebt` shifts it by the same delta as a manual balance edit.
- **Debt validation** — principal > 0; remaining ≥ 0; `remaining > principal` only for credit cards (`addDebt` / `updateDebt`); date `^\d{4}-\d{2}-\d{2}$`; `cardLast4` exactly 4 digits.
- **Zero-outstanding credit cards stay `active`** (never `paid`) so they remain selectable (`addDebt` / `updateDebt` / `recordDebtPayment` / `updateDebtPayment` / `deleteDebtPayment`).
- **Debt payments** — `amount ≤ remainingBalance` (`recordDebtPayment`); creates a `Debt Payment` entry with `source: 'debt-payment'`; those entries are **immutable from Daily** (`deleteEntry` / `updateEntry` throw).
- **Delete cascades** — `deleteAccount` blocked if any entry references it; `deleteDebt` blocked if any payment or linked entry exists.
- **Budget alert** at ≥ 80 % of `(userPercentage × monthlyIncome) / 100` (`addEntry` / `addEntries`).
- **Reconciliation** — `reconcileAccountBalance` / `reconcileCardOutstanding` (`'keep-stored'`) post an audited adjustment only when `|drift| ≥ 0.01`; normalization tolerance `0.005` (`normalizeAccountBalances` / `normalizeCardOutstandings`).
- **Widget CC routing** — explicit `debtId` → sole active card → unique `cardLast4` → >1 card parks a `PendingCcExpense` → 0 cards falls back to the account + `noCcAccountForExpense$`. Widget CC payments capped at `remainingBalance`, duplicate-guarded (`flushPendingWidgetExpensesInner`).
- **Circles** — widget circle expenses (`kind: 'circle-expense'`) never become local entries (`widgetCircleExpensePending$`); the settle auto-log is written by `CircleSyncService.#autoLogSettledCircle` calling `addEntry`.

---

## 4. Services — one line each + where they live

`src/app/core/services/`

| File | Purpose | Key constants |
|---|---|---|
| `auth.service.ts` | Google OAuth (web GIS / native social-login) + Firebase Auth + Drive scope + subscription handoff | `SCOPE_VERSION='9'`, `TOKEN_EXPIRY_BUFFER_MS=5min`, `ALL_SCOPES` incl. `drive.appdata` |
| `google-drive.service.ts` | All Drive REST v3 I/O with retry/token-refresh wrapper | `maxAttempts=4`, `baseRetryDelayMs=600`, retry on 408/429/5xx/0, one silent refresh on 401 |
| `backup-mode.service.ts` | single/family mode config (`spenza-config.json`) + Preferences mirror | `DRIVE_CONFIG_CACHE_MS = 60_000` |
| `family-sync.service.ts` | Firestore family **ledger** sync (batched, server-acked) | batch ≤ **400** (`commitRecords`), persist debounce **1500 ms** (`#schedulePersistCopy`) |
| `circle-sync.service.ts` | Circles (group splitting) listeners + expense/bill CRUD | `CIRCLE_SETTLE_EXPENSE_SOURCE='circle-settle'` |
| `circle-api.service.ts` / `family-api.service.ts` | Authed POST clients for the circle/family Cloud Functions | base `us-central1-spenza-notifications.cloudfunctions.net` |
| `subscription.service.ts` | Live Firestore Pro status + Preferences mirror for widgets | `FREE_STATUS` has `isActive: true`; flaky snapshot never downgrades |
| `payment.service.ts` | Razorpay checkout / restore / cancel | 4 hardcoded Cloud Run URLs (`FN_*`) |
| `notification.service.ts` | Push enable/disable facade + silent native token healing | `FCM_REFRESH_MAX_AGE_MS = 7 days` |
| `fcm.service.ts` | FCM registration (native + web) → `registerToken`/`unregisterToken` | |
| `local-notification.service.ts` | Daily/monthly/budget/card/salary local notifications | ids 1, 2, 999, 30001; budget dedupe **1 h**, card dedupe **6 h** |
| `notification-inbox.service.ts` | Device-local SMS-derived spend inbox (Android) | never synced to Drive/Firestore |
| `reminder.service.ts` | Firestore reminders (datetime + geofence) | `EXPIRY_GRACE_MS = 3 min`, geo timeout 8 s |
| `ai-settings.service.ts` | provider `disabled` / `hosted` / `byok` + key storage | Drive value wins over local |
| `ai-insight.service.ts` | Weekly insights via `generateInsights` | `maxCallsPerLocalePerDay = 2`, `maxTotalCallsPerDay = 5`, `maxCacheEntries = 12`, `staleCacheTtlMs = 7 d` |
| `ai-receipt-extraction.service.ts` | Gemini receipt extraction via `extractReceipt` | inline max **5 MB** |
| `ai-voice-expense.service.ts` / `ai-voice-reminder.service.ts` | transcript → structured expense / reminder | |
| `receipt-extraction.service.ts` | **Local** OCR (Tesseract `eng+tam+hin`) + PDF raster | `MAX_PDF_PAGES_TO_SCAN = 3`, `MAX_PDF_PAGES_TO_STORE_AS_IMAGE = 4`, `RECEIPT_STORAGE_TARGET_BYTES = 120 * 1024` |
| `receipt-extraction-session.service.ts` | root-scoped extraction session (survives route teardown) | monotonic `runId` guard |
| `daily-expense-draft.service.ts` | Daily form draft; persisted with the receipt via `daily-draft-storage.service.ts` (IndexedDB `spenza-daily-draft`), restored by `core/resolvers/daily-draft.resolver.ts` | `READ_TIMEOUT_MS = 1500` |
| `theme.service.ts` | theme/palette/style + native widget restyle | default theme **light**, palette `violet`, style `glass` |
| `i18n.service.ts` | en / ta / hi dictionaries | key `spenza_language` |
| `currency.service.ts` | INR / USD / AED + Intl cache | `STORAGE_KEY = 'spenza_currency'`, default locale `en-IN` |
| `storage.service.ts` | the single Capacitor Preferences gateway | owns `notification_preferences` |
| `sync.service.ts` | online/offline signal (`isOnline`) + no-op `clearQueue()` stub | |
| `sync-diagnostics.service.ts` | ring buffer of Drive/auth failures shown in Settings | `MAX_EVENTS = 50` |
| `spend-notification-access.service.ts` | Android notification-listener permission bridge | |
| `user-feedback.service.ts` | global toast channel | errors persistent by default |
| `firestore-db.ts` | **`getSharedFirestore()`** — the only allowed Firestore factory | persistent IndexedDB cache |
| `budget-events.ts` | `budgetThresholdExceeded$`, `cardUtilizationCrossed$` | thresholds literal `30 | 80` |
| `google-maps-loader.service.ts` | lazy Maps JS for location reminders | |

---

## 5. Utils — the algorithms

`src/app/core/utils/`

| File | The algorithm | Change here for |
|---|---|---|
| `circle-settlement.ts` | **Integer paise** everywhere. Equal split (`expenseSharesPaise`): participants deduped + **sorted by memberId**, `base = floor(total/n)`, first `remainder` participants get +1 paisa. `computeMemberBalances`. `computeFamilyBalances` / `computeFamilySettlementTransfers` / `computeCarriedShare` (families never change per-person shares). Greedy transfer minimisation (`computeSettlementTransfers`), ties by memberId, ≤ n−1 transfers. `buildShareSummaryText`. | split rounding, who-pays-whom, family aggregation |
| `credit-card-statement.ts` | Stored statements: `isConfirmedStatement`, `confirmedStatements`, `confirmedStatementFor`, `upsertStatementHistory`, `STATEMENT_HISTORY_LIMIT=36`. Legacy `source:'derived'` is never the truth. | statement storage |
| `credit-card-cycle.ts` | THE card engine: `cardCycleState` (status none/estimated/pending/confirmed; total = billDue + unbilledSpend), `planStatementConfirmation` + `isCleanConfirmation`, `outstandingAsOf`, `cardCycleWindows`/`cardCycleActivity`, `expenseOnlyEntries`, `debtPaymentPrefill`, `resolveDetectionCard`, date-only helpers. | card maths |
| `card-statement-message.ts` | `parseStatementMessage` — bank statement SMS/email text → total due, min due, due date, last-4. Mirrors Java `SpendNotificationClassifier.parseStatement`. | paste-message + capture |
| `pdf-js.ts` | `loadPdfJs()` — the only pdf.js loader (legacy build + worker asset `pdfjs/pdf.worker.mjs` copied by angular.json). | receipts + statement PDFs |
| `pdf-text-lines.ts` | `buildPdfTextLines` — pdf.js items → lines with column segments; repairs web-printed (Chromium) statements: private-use glyph decoding (`privateUseGlyphMap`), U+0000 spaces, kerning spaces. | PDF text repair |
| `card-statement-pdf.ts` | `parseBankStatementLines` (plain or positioned lines; summary read per column; sign meaning settled by printed totals), `compareStatementWithLedger` (amount + date ±3 d, one-to-one). | bank PDF check |
| `card-statement-export.ts` · `account-export.ts` · `file-download.ts` | `cardStatementCsv` (per bill cycle; exports `csvRow`/`csvCell`); `assetAccountCsv` / `debtCsv` / `allAccountsCsv` (full ledgers, running balance closes on the on-screen balance); `deliverTextFile` / `deliverDataUrlFile` → `FileDelivery` (native app: `FileExport` plugin → Downloads/Spenza, else share sheet; browser: share/download) + `deliveryDetail`. **Never use `<a download>` directly — Android WebView ignores it.** | statement / account / backup / bill export |
| `credit-card-insights.ts` | `UTILIZATION_THRESHOLDS=[30,80]` · `crossedUtilizationThreshold` (**upward only**) · `matchRefundCandidates` (**90-day** `REFUND_MATCH_WINDOW_DAYS`, exact amount, max 3, unclaimed only) · `cashbackEarned` | utilisation alerts, refund matching |
| `credit-card-reminders.ts` | `buildCreditCardReminderPlan`: statement ask bill+1/+2/+3 (slots 0–2) + next bill+1 (3); due −3/−2/−1 at 09:00 (4–6); due day 06/09/12/18 (7–10); overdue (11); next-cycle safety net (12). `SLOTS_PER_CARD=16`, id base `20000 + (hash%600)*16`; old 8-slot ids still cancelled. Due reminders only while bill due > 0. | card reminder timing/copy |
| `family-ledger.util.ts` | `opSig` content signature; `diffLedgerState` outgoing minimal ops with `pendingDeletes` / `pendingVerify` / tombstone guards; `applyLedgerChanges` incoming with the **divergence guard** (`localSig !== prevSig` ⇒ skip, local edit wins next push) | family merge correctness |
| `derived-balance.util.ts` | Balances derived from records, never from a synced mutable number. `computeDerivedBalances` = `initialBalance + adjustments ± − linked expenses + cash-withdrawals`. `computeDerivedOutstandings` (needs `openingOutstanding` anchor). `findBalanceDiscrepancies` / `findCardOutstandingDiscrepancies` (threshold **0.01**) | balance drift, reconciliation banners |
| `family-state-merge.ts` | Legacy whole-document merge: `mergeEntries` (timestamp LWW, tombstones always win, local receipt preserved), `mergeByUpdatedAt`, `mergeAddOnly`, `mergeBackupDocuments` | family→single merge, legacy push |
| `bill-image.ts` | `BILL_MAX_EDGE_PX=1000`, `BILL_TARGET_BYTES=200_000`, `BILL_HARD_CAP_BYTES=700_000`, `compressBillImage` (quality ladder `[0.8,0.65,0.5,0.4]`, WebP→JPEG fallback), `compressedBillToFile`, `BillImageTooLargeError` | receipt/bill compression |
| `salary-reminder.ts` | `SALARY_REMINDER_NOTIFICATION_ID=30001`; next `salaryDay` at 20:00 local, skips a month if a salary credit landed within the **5-day** grace window; `isSalaryCredit` = `increase` + `/salary\|payroll\|wages/i` | salary nudge |
| `notification-inbox.util.ts` | `AUTO_MATCH_AMOUNT_TOLERANCE = 1`; auto-marks a detection handled when a same-day logged expense matches ±1 | SMS auto-match |
| `comment-suggestions.ts` | `commentSuggestionsFor(type, {hour, history})` — personal repeats → Dining Out meal-of-day → curated per-category list (Asian household context). **Mirror:** `WidgetCommentSuggestions.java` | inbox log sheet + widget chips |
| `drive-scope.ts` | `DRIVE_APPDATA_SCOPE`, `grantedScopesIncludeDrive()` — catches a user who unticked the Drive consent box | granular-consent handling |
| `local-date.ts` | `toLocalDateString` / `parseLocalDate` / `formatLocalTime` — **always use these for `YYYY-MM-DD`** | any date handling |
| `reminder-message.ts` | daily reminder copy rotation | |

---

## 6. Data model (canonical) — `src/app/core/models/`

| File | Key exports |
|---|---|
| `expense-entry.model.ts` | `ExpenseEntry` (id, date, amount, type, limit, savings, timestamp, comment?, receipt?, accountId?, debtId?, source?, createdBy*/updatedBy*), `ExpenseReceipt` |
| `expense-limit.model.ts` | `BudgetCategory` (`Needs\|Wants\|Savings\|Growth\|Buffer`), `ExpenseLimit` |
| `asset-account.model.ts` | `AssetAccount`, `AccountBalanceAdjustment`, Create/Update/Adjust inputs |
| `debt-account.model.ts` | `DebtAccount` (+ card fields: billGenerationDay, paymentDueDay, minimumPaymentAmount, creditLimit, statement, openingOutstanding), `CardStatement`, `DebtPayment`, `DebtAdjustment` (`refund\|cash-withdrawal\|charge\|cashback`), `DEBT_PAYMENT_EXPENSE_TYPE='Debt Payment'` |
| `category-definitions.ts` | **`CATEGORY_DEFS`** (15 rows) — the single source of truth for names, icons, colour vars, groups, recommended %. `PREDEFINED_EXPENSE_TYPES`, `DEFAULT_BUDGET_PERCENTAGES`, `getCategoryDef`, `getCategoryDefByName`, `getCategoryIdByName`, `getCategoryNameById` |
| `circle.model.ts` | `CircleMember` (+`familyHeadMemberId`), `familyKeyOf`, `CircleDocument`, `CircleExpense`, `CircleExpenseBill`, `CircleInvite`, `PENDING_CIRCLE_JOIN_KEY`, `CIRCLE_SETTLE_LOGGED_KEY`, `ACTIVE_CIRCLES_CACHE_KEY`, `buildCircleLink` |
| `family-ledger.model.ts` | `LedgerRecordType` (8), `LedgerOp`, `LedgerRecord`, `ledgerDocId(type,id)`, `LedgerCopyEntry`, `LedgerChange` |
| `family-sync.model.ts` | `FamilyDocument`, `FamilyActivityDelta`, `FamilyInvite` |
| `notification-preferences.model.ts` | `NotificationPreferences` + `DEFAULT_NOTIFICATION_PREFERENCES` (reminder 21:00, budgetWarnings **on**, salary off/day 1) |
| `notification-inbox.model.ts` | `NotificationInboxItem`, kinds, statuses, storage key |
| `budget-rule-summary.model.ts` | `BudgetRuleSummary` (15 numbers) |
| `local-notification.model.ts` | `LocalNotificationSchema`, `BudgetThresholdEvent` |
| `pending-cc-expense.model.ts` | `PendingCcExpense` |
| `app-metadata.model.ts` | `AppMetadata`, metadata key constants |

**Category table (change budget defaults here):** `category-definitions.ts` (`CATEGORY_DEFS`)
Housing 30 needs · Food & Groceries 10 needs · Transportation 5 needs · Utilities 3 needs · Healthcare 2 needs · Entertainment 6 wants · Dining Out 7 wants · Shopping/Clothing 7 wants · Savings/Emergency Fund 12 savings · Investments 6 growth · Education 2 growth · Personal Care 5 wants · Subscriptions 5 wants · Miscellaneous 0 buffer · Debt Payment 0 buffer → **needs 50 / wants 30 / savings 12 / growth 8 / buffer 0**

---

## 7. Storage keys (Capacitor Preferences unless noted)

**Auth** `gapi_access_token` · `gapi_access_token_expires_at` · `gapi_auth_state` · `gapi_scope_version` · `gapi_user_email` · `firebase_refresh_token` · `firebase_uid`
**Backup mode** `spenza_backup_mode` · `spenza_shared_file_id` · `spenza_family_folder_id` · `spenza_owner_role` · `spenza_config_file_id` · `spenza_firestore_family_id`
**Family** `spenza_family_ledger_copy_v1` · `spenza_family_pending_deletes_v1` · `spenza_family_pending_verify_v1`
**Circles** `spenza_active_circles_v1` · `spenza_circle_settle_logged_v1` · `spenza_pending_circle_join_v1`
**Queues / snapshot** `spenza_widget_expense_queue_v1` · `spenza_pending_cc_expense_queue_v1` · `spenza_drive_backup_snapshot_v1` · `spenza_widget_promo_dismissed`
**Reconciliation** `spenza_balance_reconciliation_v1` · `spenza_card_reconciliation_v1`
**Card statements** `spenza_card_statement_detections_v1` (shared with Java — contract spec) · `spenza_card_statement_prompt_v1` (local snoozes)
**Notifications** `notification_preferences` · `pf_notif_enabled` · `pf_user_id` · `pf_fcm_last_registration_v1` · `spenza_fcm_pending_token_v1` · `spenza_notification_inbox_v1`
**Prefs / UI** `pf-theme` · `pf-palette` · `pf-style` · `spenza_language` · `spenza_currency` · `spenza_pro_tier` · `spenza_ai_settings_private` · `spenza_sync_diagnostics_v1`
**AI cache** `ai_weekly_insight_cache_v1` · `ai_weekly_insight_usage_v2`
**E2E only (localStorage)** `CapacitorStorage.e2e_subscription_status`

> **DO-NOT-RENAME (read by native Java):** `gapi_access_token`, `gapi_access_token_expires_at`, `firebase_refresh_token`, `pf-style`, `pf-palette`, `spenza_active_circles_v1`, `spenza_widget_expense_queue_v1`, `spenza_fcm_pending_token_v1`, `spenza_notification_inbox_v1`, `spenza_pro_tier`, `spenza_drive_backup_snapshot_v1`, `spenza_backup_mode`, `spenza_shared_file_id`, `spenza_owner_role`, `spenza_firestore_family_id`.
> Contract tests: `core/services/storage-key-contract.spec.ts`, `backup-document-contract.spec.ts`.

---

## 8. Backend — `personal-finance-pwa/functions/src/`

All HTTPS endpoints are `onRequest` (**not** callable), `invoker: 'public'`, with a manual `Authorization: Bearer <Firebase ID token>` check via `auth.ts` (`requireFirebaseUid`). Pro gate: `auth.ts` (`requireProTier`, reads `users/{uid}/subscription/status`).

| Area | File | Exports |
|---|---|---|
| Payments | `razorpay.ts` | `createRazorpaySubscription` (plan id resolved **server-side**), `verifyRazorpayPayment` (HMAC + re-fetch authoritative plan), `cancelRazorpaySubscription` (cycle-end), `restoreRazorpaySubscription` |
| Webhook | `razorpay-webhook.ts` | `razorpayWebhook` (rawBody signature; skips downgrade when `razorpaySubscriptionId` differs), `webhookHealthCheck` |
| Handoff | `subscription-handoff.ts` | `createSubscriptionHandoff` (5-min code), `redeemSubscriptionHandoff` (60 s re-redeem window → custom token) |
| FCM | `fcm.ts` | `registerToken`, `unregisterToken` (`ownerUid` ownership check) |
| Scheduler | `send-reminders.ts` (`runReminderTick`, daily part), `send-due-reminders.ts` (`runDatetimePart`), `reminder-types.ts` | `sendScheduledReminders` — `every 1 minutes`; daily part queries only web docs with `nextReminderAt <= now` (paged 500); claim = one `update` with `lastUpdateTime` precondition, no re-read; dead tokens pruned. Tests: `send-reminders.test.ts`, `send-reminders.reads.test.ts` (10,000-device read budget) |
| Backfill | `scripts/backfill-next-reminder.ts` | One-time, dry run by default (`--apply` writes): sets `nextReminderAt` on existing web devices with daily reminder on |
| Family | `family.ts` | `createFamily` (**Pro-gated**, idempotent), `createFamilyInvite` (24 h, 8-char code), `dissolveFamily`, `leaveFamily`, `redeemFamilyInvite` |
| Family ledger | `family-ledger.ts` | `commitFamilyLedger` — the native widget write path; one transaction, reads-before-writes, idempotent by ledger doc id |
| Ledger push | `ledger-push.ts` | `notifyPartnerLedgerWrite` — Firestore trigger → data FCM to the partner's native devices; `FRESH_DAYS=7`, `MAX_DATA_BYTES=3500` |
| Circles | `circles.ts` | `createCircle`, `createCircleInvite` (reuses unexpired), `redeemCircleInvite`, `previewCircleInvite`, `updateCircle` (removal guards, family rules, retro-share rule), `settleCircle`, `deleteCircle`. `MAX_MEMBERS=20`, `MAX_NAME_LENGTH=40`, `INVITE_TTL_MS=7 d` |
| Google tokens | `google-tokens.ts` | `exchangeGoogleAuthCode` (no Firebase auth — the code is the authz), `getGoogleAccessToken` (410 ⇒ re-consent) |
| AI | `ai-receipt.ts`, `ai-insights.ts`, `ai-voice.ts`, `ai-reminder.ts`, `ai-cors.ts` (`AI_CORS_ORIGINS`) | `extractReceipt` (base64 ≤ 7,000,000), `generateInsights` (Groq → Gemini fallback), `parseVoiceExpense` (transcript ≤ 1000), `parseVoiceReminder`. All four: ID token on **every** path incl. BYOK (401); Pro only for hosted keys (403) |
| MCP | `mcp/http.ts` | `mcp` (read-only Claude connector router for `/mcp`, `/oauth/*`, `/.well-known/oauth-*`, Pro-gated) |
| Not deployed | `stripe.ts`, `test-notification.ts` | legacy/unsafe — do not re-export |

Secrets/env: `RAZORPAY_KEY_ID|KEY_SECRET|PLAN_MONTHLY_ID|PLAN_YEARLY_ID|WEBHOOK_SECRET`, `GROQ_API_KEY`, `GEMINI_API_KEY`, optional `GEMINI_MODEL`, `GOOGLE_OAUTH_CLIENT_SECRET`.

---

## 9. Firestore security — `firestore.rules`

Default **deny** at `match /{document=**}`. Helpers: `isFamilyMember`, `isCircleMember`, `isActiveCircleMember`, `isCircleOwner`, `isProUser`.

| Path | Read | Write |
|---|---|---|
| `users/{uid}/subscription/{document=**}` | own | **denied** (Functions only) |
| `users/{uid}/reminders/{reminderId}` | own | own, **and location reminders require `isProUser`** |
| `families/{familyId}` | owner/partner | denied |
| `families/{familyId}/activity/{activityId}` | member | create only, `authorUid == auth.uid` |
| `families/{familyId}/state/{docId}` | member | **write-locked legacy** |
| `families/{familyId}/ledger/{recordId}` | member | create+update; **delete denied** (tombstones only) |
| `familyInvites/{inviteCode}` | owner or unredeemed | denied |
| `circles/{circleId}` | `uid in memberUids` | denied |
| `circles/{circleId}/expenses/{expenseId}` | member | active member, `authorUid` immutable, author-or-owner; **delete denied** |
| `.../bill/{billDocId}` | member | create/update by author; **delete allowed** for uploader or owner |
| `circleInvites/{inviteCode}` | owner or `revoked == false` | denied |
| `googleTokens/{uid}` | **denied** | **denied** (holds refresh tokens) |
| `mcpClients/{id}`, `mcpAuthRequests/{id}`, `mcpAuthCodes/{id}`, `mcpTokens/{id}`, `mcpGrants/{uid}` | **denied** | **denied** (MCP OAuth/tokens) |

Indexes (`firestore.indexes.json`): collection-group `reminders(type,status,notifiedAt,remindAt)` for the datetime part; `users(ownerUid,platform)` for token lookups; `users(enabled,nextReminderAt)` for the daily part (must be READY before the scheduler deploys).

---

## 10. Native Android — `android/app/src/main/java/com/spenza/app/`

Plugins registered in `MainActivity.onCreate` (before `super.onCreate` via `registerPlugin`): `SpendNotificationAccessPlugin`, `ExpenseWidgetPlugin`, `StreakWidgetPlugin`, `FileExportPlugin`.

| File | Purpose |
|---|---|
| `MainActivity.java` | BridgeActivity, plugin registration, channels, WebView tuning |
| `ExpenseWidgetProvider.java` | Expense widget rendering; 3 height tiers (`<115dp` / `115–149` / `>=150`) |
| `ExpenseWidgetActivity.java` | Native bottom-sheet quick-entry form + `SpeechRecognizer` voice |
| `WidgetExpenseQueue.java` | JSON queue `spenza_widget_expense_queue_v1`, email-stamped |
| `WidgetExpenseSyncWorker.java` | WorkManager drain: local effects → `commitFamilyLedger` (Firestore family) **or** full Drive round-trip |
| `WidgetExpenseConstants.java` | **All shared-preference key names live here** — mirror any rename |
| `WidgetCategoryPredictor.java` | On-device category prediction (recency decay + time-of-day + weekday); `snapshotExpenses` shared with comment chips |
| `WidgetCommentSuggestions.java` | Type-aware comment chips for `ExpenseWidgetActivity` (`refreshQuickChips` on category change). Mirror of `comment-suggestions.ts` |
| `WidgetSurface.java` / `WidgetTheme.java` | Canvas-rendered widget body for the 4 app styles/5 palettes |
| `StreakWidgetProvider/Plugin/Calculator` + `StreakReminder*` | Daily streak widget + 20:00 reminder |
| `SpendNotificationListenerService.java` | Reads bank/UPI notifications, 10-min dedupe, writes inbox, posts prompt |
| `SpendNotificationClassifier.java` | Pure classifier (9 types) |
| `NotificationInbox.java` / `PartnerPendingStore.java` | Device-local, never synced |
| `MyFirebaseMessagingService.java` | Token rotation stash + `family-ledger-record` data messages |
| `NotificationChannelManager.java` | Channels `expense-reminders`, `budget-alerts`, `spend-prompts`, `streak-reminders` |
| `NotificationScheduler.java` / `BootReceiver.java` | AlarmManager rescheduling, boot restore |
| `FileExportPlugin.java` | Native Downloads/Spenza (`MediaStore`) + share-sheet file delivery |

---

## 10b. UI shell, shared components and theming

**`shared/components/app-shell/app-shell.component.ts`** — the authenticated chrome around every in-app route.
- desktop sticky top nav (`navItems` — daily, monthly, limits, finances, dashboard, splits, notifications, reminders, settings)
- mobile top bar with the inbox badge from `notificationInbox.pendingCount()`
- portrait floating glass pill nav / landscape left rail, both from `mobileNavItems` (first five only)
- global `<app-credit-card-picker>` mounted whenever `expenseStore.pendingCcExpenses().length > 0`
- **`showNavigation()`** — nav hidden unless authenticated AND (single mode OR family with ids + role). *This is the anchor for "why is the nav missing".*
- `constructor` — preloads inbox badge, resumes a parked Circle-Link join from `PENDING_CIRCLE_JOIN_KEY`, starts `circleSync.startListening()`, tracks `NavigationEnd`, toasts `noCcAccountForExpense$`
- `onNavTap()` writes `--nav-tap-x/y` for the View-Transition ripple

`shared/components/bottom-nav/*` — legacy `md:hidden` bar (daily/monthly/limits/dashboard/settings); superseded by the app-shell pill.

Other shared components (all `shared/components/<dir>/<dir>.component.ts`): `section-card` (titled panel) · `chart-base` (Chart.js host, re-themes on `class`/`data-palette` mutation) · `sparkline` · `progress-ring` · `themed-select` (ControlValueAccessor) · `modal` · `toast` (renders `UserFeedbackService`) · `category-icon` · `credit-card-picker` (pending-CC overlay) · `offline-banner` · `widget-promo-dialog` · `notification-disclosure` · `spenza-logo` · `theme-toggle` · `button` · `card` · `input`.
Pipes: `currencyFormat` (**impure** — reacts to runtime currency), `dateFormat`, `percentageFormat`, `translate` (**impure** — runtime language switch).
Directive: `input[appClearable]` — native-looking clear affordance, re-dispatches a bubbling `input` event.

**`src/styles.css`** — the design-token system.
Cascade: `:root` base → `.dark` → `:root[data-palette="rose|azure|emerald|amber"]` + `.dark` twins → `:root[data-style="neumorphism|claymorphism|neobrutalism"]` + `.dark` twins → `@layer base` → `@layer utilities` (`.glass-card`, `.gradient-primary`) → reduced-motion kill-switch → per-style overrides → `.bump-nav-*` → View Transitions → `.sp-*` style previews.
Two orthogonal root attributes are set by `ThemeService.applyTheme()`: `data-palette` (recolors `--primary`/`--ring`/gradients/logo) and `data-style` (reshapes shadows/borders/radii). Light vs dark is the independent `.dark` class.
Token families: semantic surface/text (`--background --foreground --card --popover --muted --accent --border --input --ring --backdrop`), intent (`--primary --primary-glow --secondary --destructive --success --warning` + `-foreground`s), **14 category colours** (`--cat-food --cat-dining --cat-transport --cat-housing --cat-utilities --cat-health --cat-education --cat-entertainment --cat-shopping --cat-personal --cat-subscriptions --cat-savings --cat-investments --cat-misc`), radii (`--radius*`), elevation (`--shadow-sm|md|lg|glow`), gradients (`--gradient-primary|success|warm|mesh`), logo (`--logo-*`), style-specific (`--neu-shadow-ink`, `--clay-lip`, `--clay-shadow-ink`, `--nb-ink`), runtime (`--nav-tap-x/y`).
Utilities: `.glass-card` (the standard surface), `.gradient-primary`, `.gradient-text`, `.shadow-glow`, `.scrollbar-none`, `.bump-nav-*`, `.sp-*` (settings style previews).

> Components must consume **only** semantic variables — never a palette value directly — or they break under the other four palettes and four styles.

---

## 11. "Where do I change …" — fast index

| I want to change… | Go to |
|---|---|
| Category list / icons / default budget % | `core/models/category-definitions.ts` (`CATEGORY_DEFS`) |
| Budget group totals (50/30/20) | same file, `recommendedPct` column |
| Allocation-balance tolerance (±0.05 of 100) | `features/expense-limit/expense-limit.component.ts` (`isAllocationBalanced`) |
| Low-savings warning threshold (20 %) | `expense-limit.component.ts` (`onSave`) |
| Daily budget formula (`income / 30`) | `features/daily-expense/daily-expense.component.ts` (`dailyBudget`) + `core/utils/budget-summary.util.ts` (`dailyBudgetAmount`) |
| Per-category daily limit formula | `daily-expense.component.ts` (`calculateDailyLimit`) + `core/utils/budget-summary.util.ts` (`dailyTypeLimit`) |
| Receipt max upload size (10 MB) | `daily-expense.component.ts` (`prepareReceiptFile` / `maxSize`) |
| Accepted receipt MIME types | `daily-expense.component.ts` (`prepareReceiptFile` / template `accept=`) |
| Receipt compression targets | `core/utils/bill-image.ts` (`BILL_MAX_EDGE_PX`, `BILL_TARGET_BYTES`, `BILL_HARD_CAP_BYTES`) |
| OCR confidence auto-apply threshold (0.7) | `daily-expense.component.ts` (`applyReceiptExtraction`) |
| OCR languages / PDF page caps | `core/services/receipt-extraction.service.ts` (`OCR_LANGUAGES`, `MAX_PDF_PAGES_TO_SCAN`, `MAX_PDF_PAGES_TO_STORE_AS_IMAGE`, `RECEIPT_STORAGE_TARGET_BYTES`) |
| Split-bill min rows (2) / tolerance (0.01) | `daily-expense.component.ts` (`splitBillValid`) |
| Category chips shown before "Show more" (4) | `daily-expense.component.ts` (`visibleCategories`, `hasMoreCategories`) |
| Budget-warning threshold (80 %) | `features/dashboard/dashboard.component.ts` (`categoryLimitWarnings`) + Settings copy |
| Month forecast formula | `dashboard.component.ts` (`monthlyForecast`) |
| "What if" cut percentages (25 % needs / 50 %) | `dashboard.component.ts` (`whatIfCuts` / `cutPercent`) |
| AI daily call limits (2/locale, 5 total) | `core/services/ai-insight.service.ts` (`maxCallsPerLocalePerDay`, `maxTotalCallsPerDay`) |
| AI cache TTL / stale TTL | same file (`maxCacheEntries`, `staleCacheTtlMs`) |
| Monthly trend sensitivity (±5 %) | `features/monthly-expense/monthly-expense.component.ts` (`spentTrend`, `savingsTrend`) |
| Card utilisation thresholds (30/80) | `core/utils/credit-card-insights.ts` (`UTILIZATION_THRESHOLDS`) |
| Refund match window (90 d) / max 3 | `credit-card-insights.ts` (`REFUND_MATCH_WINDOW_DAYS`, `matchRefundCandidates`) |
| Credit-card reminder ladder & timing | `core/utils/credit-card-reminders.ts` (`DUE_DAY_REMINDER_HOURS`, `DUE_LEAD_DAYS`, `STATEMENT_ASK_DAYS`) |
| Card cycle maths (bill due / unbilled / pending) | `core/utils/credit-card-cycle.ts` (`cardCycleState`, `debtPaymentPrefill`) |
| Bank statement message patterns | `core/utils/card-statement-message.ts` (`parseStatementMessage`) **and** `SpendNotificationClassifier.java` (`parseStatement`) |
| Bank PDF reading / matching tolerance | `core/utils/card-statement-pdf.ts` (`parseBankStatementLines`, `compareStatementWithLedger`) · `core/services/card-statement-pdf.service.ts` |
| Statement dialog / auto-prompt window (7 d) | `shared/components/card-statement-prompt/` · `core/services/card-statement-prompt.service.ts` |
| Statements panel (history, PDF check, CSV export) | `shared/components/card-statements/` |
| Circle split rounding | `core/utils/circle-settlement.ts` (`expenseSharesPaise`) |
| Who-pays-whom minimisation | `circle-settlement.ts` (`computeSettlementTransfers`) |
| Circle member cap (20) | `functions/src/circles.ts` (`MAX_MEMBERS`) + client `splits-list.component.ts` (`memberChips`) |
| Circle invite TTL (7 d) / family invite TTL (24 h) | `functions/src/circles.ts` (`INVITE_TTL_MS`) / `functions/src/family.ts` (`createFamilyInvite`) |
| Family ledger batch size (400) | `core/services/family-sync.service.ts` (`commitRecords`) |
| Drive retry policy | `core/services/google-drive.service.ts` (`maxAttempts`, `baseRetryDelayMs`) |
| Drive config cache (60 s) | `core/services/backup-mode.service.ts` (`DRIVE_CONFIG_CACHE_MS`) |
| Drive poll interval (30 s) / boot timeout (30 s) | `src/app/app.ts` (`DRIVE_POLL_INTERVAL_MS`, `LOADING_TIMEOUT_MS`) |
| Notification defaults (21:00, warnings on) | `core/models/notification-preferences.model.ts` (`DEFAULT_NOTIFICATION_PREFERENCES`) |
| Salary reminder grace (5 d) / hour (20:00) | `core/utils/salary-reminder.ts` (`buildSalaryReminderPlan`) |
| Budget alert dedupe (1 h) / card dedupe (6 h) | `core/services/local-notification.service.ts` (`recentBudgetAlerts` / `recentUtilizationAlerts`) |
| Next daily push time (DST-safe), max lateness 60 min, 7-day failure cap | `functions/src/scheduler-utils.ts` (`nextLocalOccurrence`), `functions/src/send-reminders.ts` (`MAX_LATE_MS`, `MAX_FAIL_DAYS`) |
| Android daily reminder schedule / re-arm on start and resume | `core/services/local-notification.service.ts` (`scheduleDailyReminder`, `ensureDailyReminderScheduled`), `app.ts` (`resumeHandler`) |
| Pricing copy (₹499 / ₹3,999) | `features/settings/settings.component.ts` template + `features/subscribe/subscribe.component.ts` (`PRICING_PLANS`) |
| What Pro unlocks | see §12 |
| Theme palettes / styles | `core/services/theme.service.ts` + `features/settings/settings.component.ts` (`paletteOptions`, `styleOptions`) + `src/styles.css` |
| Languages | `core/services/i18n.service.ts` + `src/assets/i18n/*.json` |
| Currencies | `core/services/currency.service.ts` (`AppCurrency`) |
| Delete-account countdown (10 s) & Drive items removed | `settings.component.ts` (`openDeleteAccountWarning`, `executeDeleteAccount`) |
| Backup export/restore shape | `settings.component.ts` (`onExportBackupJson`, `parseBackupDocument`) |
| Firestore permissions | `firestore.rules` |
| Server-side plan ids / payment verification | `functions/src/razorpay.ts` (`createRazorpaySubscription`, `verifyRazorpayPayment`) |

---

## 12. Pro-tier surface (what is gated, and where)

| Feature | Client gate | Server gate |
|---|---|---|
| `/finances` route | `subscriptionGuard` + `data.requiresPro` in `app.routes.ts` | — |
| Dashboard "Ask AI" insights | `dashboard.component.ts` (`onGenerateAiInsights` / `subscriptionService.isPro()`) | `generateInsights` → `requireProTier` |
| Receipt scan (AI) | `daily-expense.component.ts` (`subscriptionService.isPro()`) | `extractReceipt` → `requireProTier` |
| Voice expense smart-fill | `daily-expense.component.ts` (`subscriptionService.isPro()`) | `parseVoiceExpense` → `requireProTier` |
| Voice reminder smart-fill | `reminder-form.component.ts` | `parseVoiceReminder` → `requireProTier` |
| Family mode (create family) | Settings/family-setup (`subscriptionService.isPro()`) | `createFamily` → `requireProTier` (**partner join is free by design**) |
| Spend-notification prompts | `settings.component.ts` (`subscriptionService.isPro()`) | — (device-local) |
| Budget warnings | `settings.component.ts` (`subscriptionService.isPro()`) | — |
| Location reminders | `reminder-form.component.ts` (`setType`) | **firestore.rules** (`match /users/{uid}/reminders/{reminderId}` → `isProUser`) |
| MCP connector | — | `mcp/http.ts` → `requireProTier` |
| Circles / Splits | **free by design** — no `requireProTier` anywhere in `circles.ts` | |

Client `isPro()` is UX only; the security boundary is `requireProTier` + rules.

---

## 13. Tests

| Kind | Where | Run |
|---|---|---|
| Unit (Vitest) | `src/**/*.spec.ts` | `npm test` / `vitest.config.ts` |
| Firestore rules | `firestore-tests/` | `npm run test:rules` (emulator) |
| E2E (Playwright) | `e2e/` | `npm run e2e` → `e2e-report/`, `e2e-results.json` |
| Contract tests worth knowing | `storage-key-contract.spec.ts`, `backup-document-contract.spec.ts`, `account-totals.spec.ts`, `category-definitions.spec.ts`, `circle-settlement.spec.ts`, `credit-card-*.spec.ts`, `family-ledger.util.spec.ts`, `derived-balance.util.spec.ts`, `family-state-merge.spec.ts`, `pdf-js-asset-contract.spec.ts` | |

**E2E suites** (`e2e/tests/`): `01-auth` TC-AUTH · `02-onboarding` TC-ONBD · `03-daily-expense` TC-DAILY · `04-monthly` TC-MNTH · `05-limits` TC-LMT · `06-finances-accounts` TC-FIN · `07-finances-debt` TC-DEBT · `08-dashboard` TC-DASH · `09-ai-features` TC-AI · `10-settings` TC-SET · `11-subscription` TC-SUB · `12-offline-pwa` TC-PWA · `13-route-guards` TC-GUARD · `14-reminders` TC-REM · `15-theming` TC-THEME · `16-landing` TC-LAND.
Support: `e2e/fixtures/auth.fixture.ts` (`injectAuthState`, `mockGoogleApis`, `seedAuthNoMode`, `mockEmptyDrive`), `fixtures/test-data.ts`, `helpers/page-helpers.ts` (`navigateTo`, `waitForAppReady`, `expectToast`, `confirmDialog`), `global-setup.ts` / `global-teardown.ts`.

**CI** (repo root `.github/workflows/`, *not* inside `personal-finance-pwa`):
- `deploy-firebase.yml` — push to `main`; Node 22, runs `test` job (app unit tests with 4 excluded specs, functions vitest, Firestore rules tests on Java 21), then `deploy` generates `src/environments/environment.prod.ts` from secrets, builds, deploys Hosting + Functions; validates the Razorpay live key placeholder was replaced.
- `e2e.yml` — PR + push to `main` filtered to `personal-finance-pwa/**`; concurrency-cancelled, 30-min timeout, Playwright `webServer` + Firebase emulators. **Gates merges.**

**Rule:** any change to money maths, storage keys, or the backup document shape must update the matching contract spec.

---

## 14. Change-safety checklist

Before editing anything shared, run through this:

1. **Does it touch money?** → update the matching `*.spec.ts` in `core/utils/` and re-run vitest.
2. **Does it touch the backup document shape?** → update `backup-document-contract.spec.ts`, the Settings export (`onExportBackupJson`) **and** the restore parser (`parseBackupDocument`), plus `WidgetExpenseSyncWorker.java` if native writes it.
3. **Does it touch a storage key?** → update `WidgetExpenseConstants.java` and `storage-key-contract.spec.ts`.
4. **Does it touch state that syncs?** → check `family-ledger.util.ts` (`diffLedgerState` / `applyLedgerChanges`) and add the record type to `LedgerRecordType` if new.
5. **Does it add a Firestore read/write?** → add a rule in `firestore.rules` (default-deny) and, if queried, an index.
6. **Does it call Firestore?** → `getSharedFirestore()`, never `getFirestore()`.
7. **Does it add a Pro feature?** → gate on the client *and* in the Function/rules.
8. **Does it change a date?** → use `core/utils/local-date.ts`, never raw `toISOString().slice(0,10)`.
9. **Did you run** `graphify update .` after the change (per `CLAUDE.md`)?
10. **Memory updates** → update `ai/CURRENT_STATE.md` only if open items changed; record what changed and why in the commit message, PR description, and `../msp-plan/docs/spenza/02-flaws.md` (never append to `ai/archive/TASK_HISTORY.md`); add lasting rules to `ai/AI_RULES.md`.

---

## 15. Known hazards

- `daily-expense.component.ts`, `settings.component.ts`, and `expense-store.service.ts` mix UI, orchestration and business logic — expect wide blast radius.
- `ExpenseStore.importFromSheets()` and unused `settings.import.*` i18n keys remain after Sheets removal; do not reactivate Sheets as primary persistence.
- `stripe.ts` and `test-notification.ts` are deliberately **not** exported from `functions/src/index.ts`.
- `families/{id}/state/**` is a write-locked legacy path kept only for migration.
- Several Settings/limits toasts are hardcoded English despite i18n being available.

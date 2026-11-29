# Current State

## Active Project Shape
- Spenza is an Angular 21 PWA + Capacitor Android (`com.spenza.app`) app under `personal-finance-pwa/`, hosted at `https://spenza.site` / `https://spenza-finance.web.app`.
- Active persistence: private Google Drive JSON (`appDataFolder/spenza-backup.json`) + per-record Firestore Family Ledger (`families/{id}/ledger/{type:id}`); legacy `families/{id}/state/*` is write-locked. Circles live in Firestore (`circles/{id}`); notification inbox (`spenza_notification_inbox_v1`) is device-local only.
- Account balances and credit-card outstandings are record-derived (`derived-balance.util.ts`); credit-card cycles use the record-derived engine (`credit-card-cycle.ts`).
- Backend: Firebase Functions (Node 22, `functions/src/`); hosted AI uses Groq (text) + Gemini (receipts) with optional BYOK; Razorpay billing; read-only MCP connector (`functions/src/mcp/`). Legacy `personal-finance-pwa/netlify/` folder is deleted (`WidgetExpenseConstants.FUNCTIONS_BASE_URL` still points to Netlify for native widget voice).
- Google Sheets import (`GoogleSheetsService` / `spreadsheets` scope) and the IndexedDB offline queue are removed (`SyncService` is an online/offline signal + no-op `clearQueue()` stub; only `ExpenseStore.importFromSheets()` remains).

## Open Bugs & Risks
- **P-11, restore drops debt adjustments** (from code reading, not reproduced): `SettingsComponent.parseBackupDocument()` omits `debtAdjustments`, so `ExpenseStore.restoreFromBackupDocument()` sets them to an empty list and saves that to Drive.
- **S-05 BYOK auth follow-up**: `ai-insight.service.ts`, `ai-receipt-extraction.service.ts`, `ai-voice-expense.service.ts`, and `ai-voice-reminder.service.ts` call `getFirebaseIdToken()` instead of `ensureFirebaseIdToken()`, so a BYOK user with a Drive session but no Firebase session gets HTTP 401 with no re-sign-in.
- **P-08 draft/receipt follow-ups**: `auth-callback.component.ts` (`resetAccountScopedLocalState`) and `settings.component.ts` (`onClearConfirmed`) do not clear `DailyDraftStorageService` (`spenza-daily-draft` IDB); IDB writes/removes lack timeouts if IndexedDB hangs; in-crop and edit-mode receipts are not persisted.
- **Finances / Daily accounting gaps**: `FinancesComponent.accountAdjustmentsForAccount()` reads only `accountAdjustments`, so credit-card `cash-withdrawal` adjustments do not appear in the receiving asset account's history; `DailyExpenseComponent` (`lastMonthOverspend` / `spentOnActiveDate`) still reads `expenseStore.entries()` instead of `expenseEntries()`.
- **CI test exclusions (E-01)**: `deploy-firebase.yml` excludes 4 failing unit specs (`local-notification.service.spec.ts`, `local-notification.service.e2e.spec.ts`, `ai-insight.service.spec.ts`, `no-localstorage.spec.ts` — `subscription.service.ts` calls `localStorage.getItem` in dev mode); E2E does not gate `deploy` (`14-reminders.spec.ts` TC-REM-01 failed locally without emulators).
- **MCP / Statement / Rules gaps**: `SettingsComponent` has no "Disconnect Claude" button for `/oauth/disconnect`; `card-statements.component.ts` has no quick "add missing transaction" flow from PDF checks; `firestore-tests/rules.spec.ts` lacks coverage for `circles` / `bill` rules; non-HDFC bank PDFs and bank SMS patterns remain best-effort.
- **Native reminders**: web datetime reminders do not fire notifications while closed; location reminders are native foreground/resume-only.

## Technical Debt
- Large multi-responsibility files: `daily-expense.component.ts`, `expense-store.service.ts`, `settings.component.ts`, `finances.component.ts`.
- `SettingsComponent.onExportBackupJson()` duplicates `ExpenseStore`'s `buildBackupDocument()`.
- Legacy remnants: deprecated Drive shared-folder methods in `google-drive.service.ts` (still called by `backup-mode.service.ts` recovery), disabled rotate-shared-file UI/methods in `settings.component.ts`, `ExpenseStore.importFromSheets()` + unused `settings.import.*` i18n keys, and Netlify voice URL in `WidgetExpenseConstants.java`.
- Loan/EMI `nextDueDate` local/FCM reminders and an optional debt reminder preference remain unfinished (`ai/ACCOUNT_BALANCES_DEBT_EMI_PLAN.md` Phase 4).
- Remaining hardcoded English strings (e.g., Settings/Limits toasts) and `/finances` client-only Pro gating (`Spenza_Tier_Gating_Audit.md` low-severity accepted risk).

## Blockers
- No build/test blocker in app or functions code; `deploy-firebase.yml` `test:rules` requires Java 21 (not run locally on Java 17; unverified).

## Pending Deployments & Manual Checks
*(Only S-05 is known deployed as of 2026-11-29; all other deploys and device checks below are unverified.)*
- **P-10 visual check**: narrow-screen layout (320–360px, Hindi/Tamil).
- **CI / Firebase / GCP**: `deploy-firebase.yml` first GitHub run with `test` + Java 21 `test:rules` (unverified); MCP (`functions:mcp`, Hosting, `firestore:rules`, OAuth redirect `https://spenza.site/oauth/callback`, Firestore TTLs on `expiresAt`, Claude connector test) (unverified); `firestore:rules` deploy for Circle bill/state/reminders/Pro rules (unverified); `firebase functions:delete syncWidgetExpenseToFamily` if still deployed (unverified); `GOOGLE_MAPS_API_KEY` secret + referrer allowlist for reminder map picker (unverified).
- **Android APK & device tests**: rebuild APK (`npx cap sync android` + Gradle) and test on device: P-08 draft/receipt reload, `FileExport` downloads/shares (`Downloads/Spenza`), Finances compact rows + derived-balance/card reconciliation banners + `Bill paid` state, Credit Card statement dialog / password PDF check / SMS capture / 30% utilization alert, Daily camera receipt + PDF-as-image, Circle bill attachments + camera + family settle + retro-share + widget circle row, FCM partner closed-app push + silent token refresh (`auth.mintToken`), welcome/auth-callback light/dark + `/subscribe` logged-out check (all unverified).

## Next Steps
- Visually check P-10 narrow-screen layout (320–360px, Hindi/Tamil) and run the pending Android build + device verification pass.
- Fix the 4 excluded unit specs and `TC-REM-01` E2E so `no-localstorage.spec.ts` and E2E deploy gating can be enabled.
- Monetization blueprint: `../msp-plan/docs/spenza/02-flaws.md` is the prioritized backlog; close its P0 items (B-01, B-02, B-03, S-01, S-02, C-01, C-02, P-01) before paid marketing or the next Play release.

# Project: Spenza

## What
Spenza is a personal-finance app (Angular PWA, also packaged for Android) for tracking expenses, budgets, accounts and family spending, with AI features. The current goal is to make it chargeable: fix verified flaws, add paid plans, and launch.

## Stage and customers
Live, moving to paid plans. Users and payers: individuals and families in India.

## Stack
Angular PWA in `personal-finance-pwa/` (Capacitor for Android, native Android widget), Firebase (Auth, Firestore, Hosting, Cloud Functions in `personal-finance-pwa/functions/`), Google Drive / Sheets sync, Razorpay billing, AI through Groq and Gemini, an MCP server function.

## Where things live
- Code: `personal-finance-pwa/` (app) and `personal-finance-pwa/functions/` (Cloud Functions)
- Project memory (read before code changes): `ai/CODE_MAP.md` first, then `ai/PROJECT_CONTEXT.md` and `ai/AI_RULES.md` for substantial changes. Status: `ai/CURRENT_STATE.md` (under 120 lines, open items only, no history). Frozen history: search `ai/archive/TASK_HISTORY.md` with `grep`, never read it in full or append to it.
- Live code intelligence: Graphify (`graphify query`, `graphify explain`, `graphify affected`). See the repo's CLAUDE.md.
- Plans (separate repo, start Claude with `--add-dir ../msp-plan`): `../msp-plan/docs/spenza/`
- **Backlog / flaws register (single backlog):** `../msp-plan/docs/spenza/02-flaws.md` (IDs B-xx and others)
- Decisions: `../msp-plan/docs/spenza/11-decisions.md` (IDs D-xx, always dated)
- Roadmap: `../msp-plan/docs/spenza/07-roadmap.md`
- Prices (only source of truth; must match the app's plan config): `../msp-plan/docs/spenza/reference/pricing-sheet.md`
- Agent org status file: `.claude/org/status.md`

## Where to look by area
For specific thresholds, formulas and settings, use the fast index in `ai/CODE_MAP.md` §11 ("Where do I change …").

- AI endpoints (server): `personal-finance-pwa/functions/src/ai-*.ts`. Detail: CODE_MAP §8
- Billing and Razorpay (server): `personal-finance-pwa/functions/src/razorpay*.ts`, `personal-finance-pwa/functions/src/subscription-handoff.ts`. Detail: CODE_MAP §8
- Auth helpers (server): `personal-finance-pwa/functions/src/auth.ts`, `personal-finance-pwa/functions/src/google-tokens.ts`. Detail: CODE_MAP §8
- Firestore security rules and tests: `personal-finance-pwa/firestore.rules`, `personal-finance-pwa/firestore-tests/rules.spec.ts`. Detail: CODE_MAP §9, §13
- CI/CD workflows: `.github/workflows/deploy-firebase.yml`, `.github/workflows/e2e.yml`. Detail: CODE_MAP §13
- Main store service: `personal-finance-pwa/src/app/core/services/expense-store.service.ts`. Detail: CODE_MAP §3
- Expense capture and daily form (app): `personal-finance-pwa/src/app/features/daily-expense/daily-expense.component.ts`, `personal-finance-pwa/src/app/features/notifications/notifications.component.ts`. Detail: CODE_MAP §1b
- Receipt OCR and expense draft services (app): `personal-finance-pwa/src/app/core/services/daily-expense-draft.service.ts`, `personal-finance-pwa/src/app/core/services/receipt-extraction*.service.ts`, `personal-finance-pwa/src/app/core/services/ai-receipt-extraction.service.ts`. Detail: CODE_MAP §4
- Storage keys: `personal-finance-pwa/src/app/core/services/storage.service.ts`, `personal-finance-pwa/src/app/core/services/storage-key-contract.spec.ts`, `personal-finance-pwa/android/app/src/main/java/com/spenza/app/WidgetExpenseConstants.java`. Detail: CODE_MAP §7
- Native Android widget: `personal-finance-pwa/android/app/src/main/java/com/spenza/app/ExpenseWidget*.java`, `personal-finance-pwa/android/app/src/main/java/com/spenza/app/Widget*.java`, `personal-finance-pwa/android/app/src/main/java/com/spenza/app/StreakWidget*.java`. Detail: CODE_MAP §10
- Unit tests: `personal-finance-pwa/src/**/*.spec.ts`, `personal-finance-pwa/functions/src/**/*.test.ts`. Detail: CODE_MAP §13
- E2E tests: `personal-finance-pwa/e2e/tests/*.spec.ts`, `personal-finance-pwa/e2e/fixtures/auth.fixture.ts`. Detail: CODE_MAP §13

## Rules agents must follow
- Follow the repo's CLAUDE.md / AGENTS.md and `ai/AI_RULES.md`. Read `ai/CODE_MAP.md` before any code change.
- Every fix references its flaw ID from the flaws register, in the commit message: `fix(B-01): <what changed>`.
- Claims about the code must cite a file. Re-verify a flaw against the current code before changing its status.
- Never rename the storage keys listed in `ai/AI_RULES.md` (for example `gapi_access_token`); the Android widget reads them.
- Never commit credentials, service-account JSON, `google-services.json`, keystores or `sha-keys.md`.
- Update `ai/CURRENT_STATE.md` only when open items change (under 120 lines, no history); record what changed and why in the commit message, PR description, and flaws backlog (`../msp-plan/docs/spenza/02-flaws.md`), and put lasting rules in `ai/AI_RULES.md` (never append to `ai/archive/TASK_HISTORY.md`).
- After code changes, run `graphify update .` (AST only, no API cost).
- If tests or the build were not run, say so explicitly in the report.

## Commands (run from the repo root)
- Unit tests: `cd personal-finance-pwa && npx ng test --watch=false`
- Build: `cd personal-finance-pwa && npm run build`
- Functions build: `cd personal-finance-pwa/functions && npm run build`
- Functions unit tests (Vitest, config lives in the app folder): `cd personal-finance-pwa && npx vitest run functions/src`
- Firestore rules tests (need the Firebase emulator): `cd personal-finance-pwa && npm run test:rules`
- E2E (Playwright): `cd personal-finance-pwa && npx playwright test`
- Agents: these commands use `cd personal-finance-pwa && …`; run them exactly as written, from the repo root.

## Owner limits and extra approval gates
- Pushing to `main`, deploying (Hosting, Functions, Play Store) and Firestore rule changes in production need owner approval.
- Any change to prices, plans or entitlements must match the pricing sheet and needs owner approval.
- Anything touching Razorpay live keys, payments or refunds needs owner approval.
- No paid services or new providers without approval.

# Project: Spenza

## What
Spenza is a personal-finance app (Angular PWA, also packaged for Android) for tracking expenses, budgets, accounts and family spending, with AI features. The current goal is to make it chargeable: fix verified flaws, add paid plans, and launch.

## Stage and customers
Live, moving to paid plans. Users and payers: individuals and families in India.

## Stack
Angular PWA in `personal-finance-pwa/` (Capacitor for Android, native Android widget), Firebase (Auth, Firestore, Hosting, Cloud Functions in `personal-finance-pwa/functions/`), Google Drive / Sheets sync, Razorpay billing, AI through Groq and Gemini, an MCP server function.

## Where things live
- Code: `personal-finance-pwa/` (app) and `personal-finance-pwa/functions/` (Cloud Functions)
- Project memory (read before code changes): `ai/CODE_MAP.md` first, then `ai/PROJECT_CONTEXT.md` and `ai/AI_RULES.md` for substantial changes. Status: `ai/CURRENT_STATE.md`. History: search `ai/TASK_HISTORY.md` with `rg`, never read it in full.
- Live code intelligence: Graphify (`graphify query`, `graphify explain`, `graphify affected`). See the repo's CLAUDE.md.
- Plans (separate repo, start Claude with `--add-dir ../msp-plan`): `../msp-plan/docs/spenza/`
- **Backlog / flaws register (single backlog):** `../msp-plan/docs/spenza/02-flaws.md` (IDs B-xx and others)
- Decisions: `../msp-plan/docs/spenza/11-decisions.md` (IDs D-xx, always dated)
- Roadmap: `../msp-plan/docs/spenza/07-roadmap.md`
- Prices (only source of truth; must match the app's plan config): `../msp-plan/docs/spenza/reference/pricing-sheet.md`
- Agent org status file: `.claude/org/status.md`

## Rules agents must follow
- Follow the repo's CLAUDE.md / AGENTS.md and `ai/AI_RULES.md`. Read `ai/CODE_MAP.md` before any code change.
- Every fix references its flaw ID from the flaws register, in the commit message: `fix(B-01): <what changed>`.
- Claims about the code must cite a file. Re-verify a flaw against the current code before changing its status.
- Never rename the storage keys listed in `ai/AI_RULES.md` (for example `gapi_access_token`); the Android widget reads them.
- Never commit credentials, service-account JSON, `google-services.json`, keystores or `sha-keys.md`.
- After a major task, update `ai/CURRENT_STATE.md` briefly and append a short entry to `ai/TASK_HISTORY.md`, as CLAUDE.md says.
- After code changes, run `graphify update .` (AST only, no API cost).
- If tests or the build were not run, say so explicitly in the report.

## Commands (run from the repo root)
- Unit tests: `cd personal-finance-pwa && npx ng test --watch=false`
- Build: `cd personal-finance-pwa && npm run build`
- Functions build: `cd personal-finance-pwa/functions && npm run build`
- Functions unit tests (Vitest, config lives in the app folder): `cd personal-finance-pwa && npx vitest run functions/src`
- Firestore rules tests (need the Firebase emulator): `cd personal-finance-pwa && npm run test:rules`
- E2E (Playwright): `cd personal-finance-pwa && npx playwright test`

## Owner limits and extra approval gates
- Pushing to `main`, deploying (Hosting, Functions, Play Store) and Firestore rule changes in production need owner approval.
- Any change to prices, plans or entitlements must match the pricing sheet and needs owner approval.
- Anything touching Razorpay live keys, payments or refunds needs owner approval.
- No paid services or new providers without approval.

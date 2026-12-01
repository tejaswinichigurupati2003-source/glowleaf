# Glowleaf

Creator collaboration operations. Upload a creator roster, negotiate fees within pre-approved limits, and see every creator confirmed or accounted for. Public, with no account wall.

- Upload an `.xlsx`, review a preflight preview, then explicitly start a **Simulation** (isolated, never sends email) or **Live** run.
- Durable two-hour execution window (Vercel Workflow): reminder at 60 minutes, reconciliation and finalization at 120.
- Business rules are independent of UI, model, mailbox and clock adapters; simulation and live share one engine.
- Outcomes: `CONFIRMED`, `DECLINED`, `NO_RESPONSE`, `ESCALATED`. Failures go to a persistent **Needs attention** queue.

## Stack

Next.js (App Router) · TypeScript · Tailwind · Neon Postgres + Drizzle · Vercel Workflow · Gmail API · Gemini (Zod-validated) · ExcelJS · Vitest · Playwright · Cloudflare Turnstile.

## Develop

```bash
npm install
cp .env.example .env.local        # fill values; see docs/SETUP.md
npm run db:migrate                # needs DATABASE_URL
npm run dev
```

Without `DATABASE_URL`, set `GLOWLEAF_LOCAL_DB=1` to use an embedded Postgres (local development and browser tests only).

## Verify

```bash
npm run typecheck && npm run lint && npm test
npm run build && npm run test:e2e   # e2e uses an installed Edge by default; PW_CHANNEL=chromium in CI
```

## Operations

- Setup and variable reference: [docs/SETUP.md](docs/SETUP.md)
- Gmail is connected by the owner at `/owner` using `OWNER_SETUP_SECRET`.
- `.github/workflows/health.yml` probes `/api/health/watchdog` every ~5 minutes (best effort). Set repository variable `GLOWLEAF_URL` and secret `WATCHDOG_SECRET`.

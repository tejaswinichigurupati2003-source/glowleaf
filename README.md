# Glowleaf

**Live app:** https://glowleaf-bay.vercel.app  ·  **Repo:** https://github.com/tejaswinichigurupati2003-source/glowleaf

Try it in two clicks: open the live app, choose **Use sample workbook**, add any email, validate, then **Start simulation**. Simulation never sends email. A plain script can drive the same flow over HTTP (see *API for scripts* below).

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

## API for scripts and test harnesses

Everything the UI does is available over HTTP, so a plain script can run a full simulation. Keep the session cookie between calls (runs are isolated per visitor).

```bash
BASE=https://glowleaf-bay.vercel.app
# 1. Upload the workbook (Creators + Invitations sheets). Simulation defaults the product name to the campaign name.
curl -c jar -F file=@input.xlsx -F fallbackEmail=you@brand.com -F mode=simulation $BASE/api/runs       # -> { runId, detail, ... }
# 2. Start the simulation, optionally script creator replies, then advance the simulated clock.
curl -b jar -X POST $BASE/api/runs/$RUN/start
curl -b jar -X POST $BASE/api/runs/$RUN/sim -H 'Content-Type: application/json' -d '{"action":"reply","inviteId":"INV-001","text":"Yes, I accept the offer."}'
curl -b jar -X POST $BASE/api/runs/$RUN/sim -H 'Content-Type: application/json' -d '{"action":"advance","minutes":125}'
# 3. Read the result. `reportLines` is the brief's format: INV-001 | CONFIRMED | 12000
curl -b jar $BASE/api/runs/$RUN
```

- Invalid input returns a JSON `{ error, message }` with a 4xx status (unreadable file `422`, wrong type `415`, too large `413`, validation problems `422` with an `errors` list by sheet, row and field). Nothing is sent and the app keeps running.
- Simulation never sends email. Live mode additionally needs a real product name, a Turnstile check and a connected mailbox.
- `node scripts/smoke-script-client.mjs <base-url>` exercises this path as a non-browser client.

## Operations

- Setup and variable reference: [docs/SETUP.md](docs/SETUP.md)
- Gmail is connected by the owner at `/owner` using `OWNER_SETUP_SECRET`.
- `.github/workflows/health.yml` probes `/api/health/watchdog` every ~5 minutes (best effort). Set repository variable `GLOWLEAF_URL` and secret `WATCHDOG_SECRET`.

### Real sends from a script

With the owner-issued `GRADER_KEY`: `curl -H "X-Glowleaf-Key: <key>" -F file=@creators.xlsx -F mode=live -F autostart=true -F fallbackEmail=you@brand.com https://<app>/api/runs`. Without a key, scripts run in Simulation and no email is sent.

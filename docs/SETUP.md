# Glowleaf setup

Credential-independent work (engine, workbook validation, simulation, UI) runs with no keys. Live outreach stays disabled until every integration below is ready.

## Variables

| Variable | Source | Vercel env | Required |
|---|---|---|---|
| `APP_URL` | Deployed URL, or `http://localhost:3000` locally | Production, Preview | Yes |
| `DATABASE_URL` | Neon console, pooled connection string | All | Yes |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Google AI Studio | Production | Live only |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Existing Google Cloud OAuth client | Production | Live only |
| `GOOGLE_REDIRECT_URI` | `<APP_URL>/api/owner/gmail/callback` | Production | Live only |
| `GMAIL_EXPECTED_SENDER_EMAIL` | The mailbox that must be connected | Production | Live only |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` | Production | Live only |
| `SESSION_SECRET` | `openssl rand -base64 32` | All | Yes |
| `OWNER_SETUP_SECRET` | Any long random string | Production | Live only |
| `WATCHDOG_SECRET` | Any long random string; also a GitHub Actions secret | Production | Yes for health checks |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile widget | Production | Live only |
| `SENDER_NAME` | Display name on outgoing mail, default "Glowleaf Creator Partnerships" | Optional | No |
| `OWNER_VIEW_OPEN` | `true` lets every visitor read every campaign, read-only (acting still needs the owner or the campaign's own browser). Unset or any other value keeps campaigns private | Optional | No |
| `MAX_*` limits | Defaults in `.env.example` | Optional | No |

Only the Turnstile site key is public. Never prefix server credentials with `NEXT_PUBLIC_`.

## Gmail OAuth (existing client)

1. Add `<APP_URL>/api/owner/gmail/callback` (and the localhost equivalent) to the client's authorized redirect URIs.
2. Scopes requested: `gmail.send` and `gmail.readonly` only. No delete or modify scopes.
3. If the consent screen is in Testing mode, add the sender mailbox as a test user. Refresh tokens expire after 7 days in Testing mode, so publish the app or expect reconnect prompts.
4. Connect from the owner setup page using `OWNER_SETUP_SECRET`. The connected address must equal `GMAIL_EXPECTED_SENDER_EMAIL`.

## Local

```powershell
npm install
npx drizzle-kit migrate   # needs DATABASE_URL in .env.local
npm run dev
```

## Integration readiness

| Integration | State |
|---|---|
| Database schema and migration | Generated (`drizzle/0000_init.sql`), not yet applied |
| Gmail | Pending: no credentials supplied, not connected |
| Gemini | Pending: no key supplied |
| Turnstile | Pending: no keys supplied |
| Vercel Workflow execution | Not yet implemented |
| Deployment | Not yet done |

## Email deliverability (cold mail from a new sender)

Mail to people who have never heard from the sender often lands in Spam at first, even when SPF, DKIM and DMARC pass. This is reputation, not a bug. What helps, in order of impact:

1. **Ask the first recipients to rescue it.** In Spam, click "Not spam", then add the sender to Contacts. A reply from the recipient builds trust faster than anything else.
2. **Keep creator mail personal.** Creator emails are plain text with a display name, no HTML template and no unsubscribe header, since those push mail to Promotions, Updates or Spam. Manager reports are branded HTML.
3. **Start small.** Send to a few creators first, then ramp up. The per-day caps (`MAX_CREATOR_EMAILS_PER_DAY`) protect reputation as well as quota.
4. **Domain hardening (Workspace admin).** Move DKIM to a 2048-bit key (Admin console > Apps > Gmail > Authenticate email), and move DMARC from `p=none` toward `quarantine` once reports look clean.
5. **Use a mailbox with history.** A mailbox that has sent and received real conversations delivers better than a brand-new one.

## Trusted script access (GRADER_KEY)

Live starts normally need a human Turnstile check, which a script cannot pass. Set `GRADER_KEY` (16+ random characters) and share it privately with whoever runs automated tests. They send it as the `X-Glowleaf-Key` header with `mode=live` and `autostart=true` on `POST /api/runs`, and one call uploads, validates and starts real outreach. Quotas, the daily sending caps and validation (including refusal of placeholder addresses) still apply. Unset the variable to turn this off.

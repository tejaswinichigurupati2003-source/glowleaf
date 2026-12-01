export type Integration = "core" | "database" | "gemini" | "gmail" | "secrets" | "turnstile";

const REQUIRED: Record<Integration, string[]> = {
  core: ["APP_URL"],
  database: ["DATABASE_URL"],
  gemini: ["GEMINI_API_KEY", "GEMINI_MODEL"],
  gmail: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "GMAIL_EXPECTED_SENDER_EMAIL"],
  secrets: ["TOKEN_ENCRYPTION_KEY", "SESSION_SECRET", "OWNER_SETUP_SECRET", "WATCHDOG_SECRET"],
  turnstile: ["NEXT_PUBLIC_TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"],
};

export interface Readiness { integration: Integration; ready: boolean; missing: string[] }

/** Reports missing configuration per integration. Never returns values. */
export function readiness(env: Record<string, string | undefined> = process.env): Readiness[] {
  return (Object.keys(REQUIRED) as Integration[]).map((integration) => {
    const missing = REQUIRED[integration].filter((k) => !env[k]?.trim());
    return { integration, ready: missing.length === 0, missing };
  });
}

/** Live outreach needs every integration; simulation needs only the database for persistence. */
export function liveBlockers(env: Record<string, string | undefined> = process.env): string[] {
  return readiness(env).filter((r) => !r.ready).map((r) => `${r.integration}: ${r.missing.join(", ")}`);
}

const int = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : d;
};

export function limits(env: Record<string, string | undefined> = process.env) {
  return {
    // Vercel rejects request bodies over ~4.5 MB before our code runs, so 4 MiB is the largest limit we can enforce with a clear message.
    maxUploadBytes: int(env.MAX_UPLOAD_BYTES, 4_194_304),
    maxInvitations: int(env.MAX_INVITATIONS_PER_UPLOAD, 15),
    liveStartsPerHour: int(env.MAX_LIVE_STARTS_PER_HOUR, 2),
    creatorEmailsPerDay: int(env.MAX_CREATOR_EMAILS_PER_DAY, 100),
    reportEmailsPerDay: int(env.MAX_REPORT_EMAILS_PER_DAY, 50),
  };
}

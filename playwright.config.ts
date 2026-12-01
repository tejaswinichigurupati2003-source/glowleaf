import { defineConfig } from "@playwright/test";

const PORT = 3101;

// Uses an installed browser by default so no download is needed locally.
// In CI: `npx playwright install chromium` and run with PW_CHANNEL=chromium.
const channel = process.env.PW_CHANNEL ?? "msedge";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, ...(channel === "chromium" ? {} : { channel }), trace: "retain-on-failure" },
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    // DATABASE_URL is forced empty so tests never touch a real database even when .env.local defines one.
    env: { DATABASE_URL: "", GLOWLEAF_LOCAL_DB: "1", GLOWLEAF_LOCAL_DB_DIR: "memory://", APP_URL: `http://localhost:${PORT}`, GOOGLE_CLIENT_ID: "", GEMINI_API_KEY: "", OWNER_SETUP_SECRET: "e2e-owner-secret-0123456789", SESSION_SECRET: "e2e-session-secret-0123456789-abcdef" },
  },
});

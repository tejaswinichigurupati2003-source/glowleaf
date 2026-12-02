import { describe, it, expect } from "vitest";
import { readiness, liveBlockers, limits } from "../src/lib/config/readiness";

describe("readiness", () => {
  it("reports missing variables per integration, names only", () => {
    const r = readiness({ GEMINI_API_KEY: "secret-value", GEMINI_MODEL: "m" });
    expect(r.find((x) => x.integration === "gemini")?.ready).toBe(true);
    expect(r.find((x) => x.integration === "gmail")?.missing).toContain("GOOGLE_CLIENT_ID");
    expect(JSON.stringify(r)).not.toContain("secret-value");
  });
  it("blocks live mode until all integrations are configured", () => {
    expect(liveBlockers({}).length).toBe(5);
  });
  it("falls back to default limits on invalid values", () => {
    expect(limits({ MAX_UPLOAD_BYTES: "abc", MAX_INVITATIONS_PER_UPLOAD: "10" })).toMatchObject({ maxUploadBytes: 4194304, maxInvitations: 10 });
  });
});

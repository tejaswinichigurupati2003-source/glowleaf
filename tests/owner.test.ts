import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import { isOwner, ownerToken, OWNER_TTL_MS } from "../src/lib/server/owner";

beforeAll(() => { process.env.SESSION_SECRET = "unit-test-session-secret-0123456789"; });
const req = (cookie?: string) => new NextRequest("https://x.example/api/runs", { headers: cookie ? { cookie: `gl_owner=${cookie}` } : {} });

describe("owner session cookie", () => {
  it("accepts a freshly issued token", () => { expect(isOwner(req(ownerToken()))).toBe(true); });
  it("rejects no cookie, tampering and garbage", () => {
    expect(isOwner(req())).toBe(false);
    const t = ownerToken();
    expect(isOwner(req(t.slice(0, -2) + "xx"))).toBe(false);
    expect(isOwner(req("owner.9999999999999.forged"))).toBe(false);
  });
  it("expires after 30 days", () => {
    const now = Date.now();
    const old = ownerToken(now - OWNER_TTL_MS - 1000);
    expect(isOwner(req(old), now)).toBe(false);
    expect(isOwner(req(ownerToken(now)), now + OWNER_TTL_MS - 1000)).toBe(true);
  });
  it("is never owner when the server has no session secret", () => {
    const t = ownerToken();
    const saved = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    expect(isOwner(req(t))).toBe(false);
    process.env.SESSION_SECRET = saved;
  });
});

import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { sameOrigin } from "../src/lib/server/http";

const req = (headers: Record<string, string> = {}) =>
  new NextRequest("https://glowleaf.example/api/runs", { method: "POST", headers: { host: "glowleaf.example", ...headers } });

describe("request origin check", () => {
  it("allows non-browser clients that send neither Origin nor Sec-Fetch-Site", () => {
    expect(sameOrigin(req())).toBe(true);
  });
  it("allows the app's own origin", () => {
    expect(sameOrigin(req({ origin: "https://glowleaf.example", "sec-fetch-site": "same-origin" }))).toBe(true);
  });
  it("blocks a foreign Origin", () => {
    expect(sameOrigin(req({ origin: "https://evil.example" }))).toBe(false);
  });
  it("blocks cross-site browser requests even when Origin is missing", () => {
    expect(sameOrigin(req({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(sameOrigin(req({ "sec-fetch-site": "same-site" }))).toBe(false);
  });
});

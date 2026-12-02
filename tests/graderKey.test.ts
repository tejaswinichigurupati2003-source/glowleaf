import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { hasGraderKey } from "@/lib/server/graderKey";

const req = (key?: string) => new NextRequest("http://x.test/api/runs", { headers: key ? { "x-glowleaf-key": key } : {} });
const KEY = "k".repeat(24);

describe("grader key", () => {
  afterEach(() => { delete process.env.GRADER_KEY; });
  it("accepts only the exact configured key", () => {
    process.env.GRADER_KEY = KEY;
    expect(hasGraderKey(req(KEY))).toBe(true);
    expect(hasGraderKey(req("wrong"))).toBe(false);
    expect(hasGraderKey(req())).toBe(false);
  });
  it("is off when unset or too short", () => {
    expect(hasGraderKey(req(KEY))).toBe(false);
    process.env.GRADER_KEY = "short";
    expect(hasGraderKey(req("short"))).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { encrypt, decrypt, sign, verify } from "../src/lib/security/crypto";
import { geminiInterpreter } from "../src/lib/adapters/gemini";
import { buildRaw, classify } from "../src/lib/adapters/gmail";
import { renderEmailHtml } from "../src/lib/domain/emailHtml";
import { SimMailbox, simInterpreter } from "../src/lib/adapters/sim";
import { initialState } from "../src/lib/domain/engine";

const ctx = { state: initialState(1000000, 1400000), deliverables: "1 Reel", postDeadline: "2026-12-15" };

describe("crypto", () => {
  it("round-trips and rejects tampering", () => {
    const k = randomBytes(32);
    const c = encrypt("refresh-token", k);
    expect(decrypt(c, k)).toBe("refresh-token");
    const bad = Buffer.from(c, "base64"); bad[bad.length - 1] ^= 1;
    expect(() => decrypt(bad.toString("base64"), k)).toThrow();
  });
  it("signs and verifies state tokens", () => {
    expect(verify(sign("abc", "s"), "s")).toBe("abc");
    expect(verify(sign("abc", "s"), "other")).toBeNull();
  });
});

describe("gemini adapter", () => {
  it("validates structured output with Zod", async () => {
    const i = geminiInterpreter(async () => JSON.stringify({ intent: "accept", feeInr: 10000 }));
    expect((await i.interpret("yes", ctx)).intent).toBe("accept");
  });
  it("accepts null for empty fields, as real models emit", async () => {
    const raw = JSON.stringify({ intent: "decline", feeInr: null, currency: null, conditions: null, optOut: true, evidence: "Stop emailing me." });
    const f = await geminiInterpreter(async () => raw).interpret("Stop emailing me.", ctx);
    expect(f).toMatchObject({ intent: "decline", feeInr: null, currency: "INR", conditions: [], optOut: true });
  });
  it("maps invalid output and timeouts to typed errors", async () => {
    await expect(geminiInterpreter(async () => "not json").interpret("x", ctx)).rejects.toMatchObject({ kind: "validation" });
    await expect(geminiInterpreter(async () => JSON.stringify({ intent: "bogus" })).interpret("x", ctx)).rejects.toMatchObject({ kind: "validation" });
    await expect(geminiInterpreter(() => new Promise(() => {}), 10).interpret("x", ctx)).rejects.toMatchObject({ kind: "transient" });
  });
});

describe("gmail adapter", () => {
  it("prevents header injection", () => {
    const raw = Buffer.from(buildRaw({ to: "a@b.in\r\nBcc: evil@x.in", subject: "Hi\r\nBcc: x", body: "b", key: "k" }, "me@x.in"), "base64url").toString();
    expect(raw).not.toMatch(/^Bcc:/m);
  });
  it("classifies revoked auth, throttling, and unknown failures", () => {
    expect(classify({ response: { data: { error: "invalid_grant" } } }).kind).toBe("auth");
    expect(classify({ code: 429 }).kind).toBe("transient");
    expect(classify({ code: 400 }).kind).toBe("permanent");
    expect(classify(new Error("socket hang up")).kind).toBe("uncertain");
  });
});

describe("simulation adapters", () => {
  it("interprets the documented examples without a model", async () => {
    expect((await simInterpreter.interpret("Yes, I accept ₹10,000 for the stated deliverables.", ctx)).intent).toBe("accept");
    expect((await simInterpreter.interpret("My rate is ₹12,000.", ctx)).intent).toBe("state_rate");
    expect((await simInterpreter.interpret("Sounds interesting.", ctx)).intent).toBe("ambiguous");
    expect((await simInterpreter.interpret("Stop emailing me.", ctx)).optOut).toBe(true);
    expect((await simInterpreter.interpret("₹12,000 works, provided it includes exclusivity.", ctx)).conditions[0].type).toBe("exclusivity");
  });
  it("reconciles an uncertain send instead of resending", async () => {
    const mb = new SimMailbox();
    mb.failNextAfterSend = true;
    const req = { to: "a@b.in", subject: "s", body: "b", key: "K" };
    await expect(mb.send(req)).rejects.toThrow();
    expect(await mb.findSent(req)).not.toBeNull();
  });
});

describe("email rendering and headers", () => {
  const decode = (raw: string) => Buffer.from(raw, "base64url").toString("utf8");
  const body = "Hi Riya,\n\nHere's the plan:\n\n  Campaign: Glow Serum Launch\n  Fee: ₹10,000\n\nWarm regards,\nGlowleaf";
  it("sends creator mail as polished multipart (plain + branded HTML) with a display name", () => {
    const m = decode(buildRaw({ to: "r@x.in", subject: "[INV-001] Hello", body, key: "k", kind: "creator" }, "me@x.in", "Glowleaf Creator Partnerships"));
    expect(m).toContain('From: "Glowleaf Creator Partnerships" <me@x.in>');
    expect(m).toContain("multipart/alternative; boundary=");
    expect(m).toContain("Content-Type: text/plain");
    expect(m).toContain("Content-Type: text/html");
    expect(m).not.toContain("List-Unsubscribe"); // one-to-one negotiation, not bulk mail
    expect(m).not.toContain("X-Glowleaf-Key");
  });
  it("threads replies with In-Reply-To and References and keeps the subject unchanged", () => {
    const m = decode(buildRaw({ to: "r@x.in", subject: "[INV-001] Collaboration invitation: Glow", body, key: "k", kind: "creator", inReplyTo: "<abc@mail.gmail.com>", references: "<root@mail.gmail.com> <abc@mail.gmail.com>" }, "me@x.in"));
    expect(m).toContain("In-Reply-To: <abc@mail.gmail.com>");
    expect(m).toContain("References: <root@mail.gmail.com> <abc@mail.gmail.com>");
    expect(m).toContain("Subject: =?UTF-8?B?");
    expect(m).toMatch(/^X-Glowleaf-Ref: [0-9a-f]{16}$/m);
  });
  it("sends internal mail as multipart with a branded HTML version", () => {
    const m = decode(buildRaw({ to: "m@x.in", subject: "s", body, key: "k", kind: "internal" }, "me@x.in"));
    expect(m).toContain("multipart/alternative; boundary=");
    expect(m).toContain("Content-Type: text/html");
    expect(m).not.toContain("List-Unsubscribe");
  });
  it("renders a details card, escapes HTML, and keeps report lines monospace", () => {
    const html = renderEmailHtml(body + "\n\n<script>alert(1)</script>");
    expect(html).toContain("Glow Serum Launch");
    expect(html).toContain("₹10,000");
    expect(html).not.toContain("<script>");
    expect(renderEmailHtml("INV-001 | CONFIRMED | 12000\nINV-002 | DECLINED | -")).toContain("<pre");
  });
});

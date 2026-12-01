import { describe, it, expect } from "vitest";
import { initialState, FactsSchema, type Facts } from "../src/lib/domain/engine";
import { applyReply, applyTimer, buildSummaries, matchesConversation, stripQuoted, type InvView } from "../src/lib/domain/run";

const inv = (p: Partial<InvView> = {}): InvView => ({
  inviteId: "INV-001", creatorName: "Riya Kapoor", creatorEmail: "riya@creators.in", managerEmail: "m@brand.in",
  campaign: "Glow", product: "Serum", deliverables: "1 Reel", postDeadline: "2026-12-15",
  state: initialState(1000000, 1400000), hasReplied: false, reminderSent: false, initialSent: true, threadId: "T1", ...p,
});
const f = (p: Partial<Facts>) => FactsSchema.parse({ intent: "other", feeInr: null, ...p });

describe("run logic", () => {
  it("sends exactly one reminder at 60 minutes, only if the creator never replied", () => {
    const a = applyTimer(inv(), 61);
    expect(a.intents).toHaveLength(1);
    expect(a.intents[0].subject).toMatch(/^\[INV-001\]/);
    expect(applyTimer(inv({ reminderSent: true }), 90).intents).toHaveLength(0);
    expect(applyTimer(inv({ hasReplied: true }), 61).intents).toHaveLength(0);
    expect(applyTimer(inv(), 59).intents).toHaveLength(0);
  });
  it("finalizes silence as NO_RESPONSE at 120 minutes", () => {
    expect(applyTimer(inv(), 120).state.outcome).toBe("NO_RESPONSE");
  });
  it("escalation email uses the exception subject and names the question", () => {
    const r = applyReply(inv(), f({ intent: "accept", feeInr: 12000, evidence: "includes exclusivity", conditions: [{ type: "exclusivity", excerpt: "exclusivity" }] }), 1);
    expect(r.intents[0].subject).toBe("ESCALATION [INV-001]");
    expect(r.intents[0].to).toBe("m@brand.in");
    expect(r.intents[0].body).toContain("The decision for you:");
  });
  it("sends no acknowledgement on opt-out", () => {
    expect(applyReply(inv(), f({ intent: "decline", optOut: true }), 1).intents).toHaveLength(0);
  });
  it("matches by thread and sender, not subject", () => {
    const m = { id: "1", threadId: "T1", from: "RIYA@creators.in", body: "", receivedAt: new Date() };
    expect(matchesConversation(inv(), m)).toBe(true);
    expect(matchesConversation(inv(), { ...m, from: "other@x.in" })).toBe(false);
    expect(matchesConversation(inv(), { ...m, threadId: "T2" })).toBe(false);
  });
  it("ignores quoted history", () => {
    expect(stripQuoted("No thanks, not for me.\n\nOn Mon, Riya wrote:\n> Yes I accept INR 10,000")).toBe("No thanks, not for me.");
  });
  it("partitions summaries by campaign and manager in the specified line format", () => {
    const s = buildSummaries([
      { inviteId: "INV-001", outcome: "CONFIRMED", confirmedPaise: 1200000, campaign: "A", managerEmail: "m@b.in" },
      { inviteId: "INV-002", outcome: "DECLINED", confirmedPaise: null, campaign: "A", managerEmail: "m@b.in" },
      { inviteId: "INV-003", outcome: "NO_RESPONSE", confirmedPaise: null, campaign: "B", managerEmail: "m@b.in" },
    ]);
    expect(s).toHaveLength(2);
    expect(s[0].body).toBe("INV-001 | CONFIRMED | 12000\nINV-002 | DECLINED | -");
  });
});

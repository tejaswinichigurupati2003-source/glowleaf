import { describe, it, expect } from "vitest";
import { decide, initialState, FactsSchema, type Facts } from "../src/lib/domain/engine";

const f = (p: Partial<Facts>): Facts => FactsSchema.parse({ intent: "other", feeInr: null, ...p });
const s0 = () => initialState(1000000, 1400000);

describe("negotiation engine", () => {
  it("confirms explicit acceptance of the current offer", () => {
    const d = decide(s0(), f({ intent: "accept", feeInr: 10000 }));
    expect(d.action).toEqual({ kind: "CONFIRM", feePaise: 1000000 });
    expect(d.state.outcome).toBe("CONFIRMED");
  });
  it("asks for commitment on a stated rate within cap, then confirms", () => {
    const d = decide(s0(), f({ intent: "state_rate", feeInr: 12000 }));
    expect(d.action).toEqual({ kind: "REQUEST_COMMITMENT", feePaise: 1200000 });
    expect(d.state.outcome).toBeNull();
    expect(decide(d.state, f({ intent: "accept", feeInr: 12000 })).action).toEqual({ kind: "CONFIRM", feePaise: 1200000 });
  });
  it("never confirms from a stated rate alone, even one at or below the standard fee", () => {
    for (const fee of [8000, 10000]) {
      const d = decide(s0(), f({ intent: "state_rate", feeInr: fee }));
      expect(d.action).toEqual({ kind: "REQUEST_COMMITMENT", feePaise: 1000000 });
      expect(d.state.outcome).toBeNull();
      expect(decide(d.state, f({ intent: "accept" })).action).toEqual({ kind: "CONFIRM", feePaise: 1000000 });
    }
  });
  it("clarifies once, then declines", () => {
    const a = decide(s0(), f({ intent: "ambiguous" }));
    expect(a.action.kind).toBe("CLARIFY");
    expect(decide(a.state, f({ intent: "ambiguous" })).state.outcome).toBe("DECLINED");
  });
  it("escalates conditional acceptance", () => {
    const d = decide(s0(), f({ intent: "accept", feeInr: 12000, conditions: [{ type: "exclusivity", excerpt: "includes exclusivity" }] }));
    expect(d.action.kind).toBe("ESCALATE");
    expect(d.state.outcome).toBe("ESCALATED");
  });
  it("counters once at max then declines", () => {
    const a = decide(s0(), f({ intent: "state_rate", feeInr: 18000 }));
    expect(a.action).toEqual({ kind: "COUNTER_MAX", feePaise: 1400000 });
    expect(decide(a.state, f({ intent: "state_rate", feeInr: 16000 })).action.kind).toBe("DECLINE");
  });
  it("suppresses on opt-out without acknowledgement", () => {
    const d = decide(s0(), f({ intent: "decline", optOut: true }));
    expect(d.action.kind).toBe("SUPPRESS");
    expect(d.state.suppressed).toBe(true);
  });
  it("enforces stored cap against injected confirmation", () => {
    expect(decide(s0(), f({ intent: "accept", feeInr: 20000 })).action).toEqual({ kind: "COUNTER_MAX", feePaise: 1400000 });
  });
  it("never confirms above the cap", () => {
    const d = decide({ ...s0(), counteredAtMax: true }, f({ intent: "accept", feeInr: 20000 }));
    expect(d.state.confirmedPaise).toBeNull();
  });
  it("does not reopen a terminal conversation", () => {
    const done = decide(s0(), f({ intent: "decline" })).state;
    expect(decide(done, f({ intent: "accept", feeInr: 10000 })).action.kind).toBe("NONE");
  });
  it("escalates instead of exceeding three automated responses", () => {
    expect(decide({ ...s0(), responses: 3 }, f({ intent: "state_rate", feeInr: 12000 })).action.kind).toBe("ESCALATE");
  });
});

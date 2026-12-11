import { z } from "zod";

export const MAX_AUTOMATED_RESPONSES = 3;

export const ConditionType = z.enum([
  "exclusivity", "usage_rights", "changed_deliverables", "changed_deadline", "extra_charges", "other",
]);

/** Structured facts the interpreter (Gemini or a simulation stub) must return. Code decides what to do. */
export const FactsSchema = z.object({
  intent: z.enum(["accept", "decline", "state_rate", "ambiguous", "other"]),
  // Models commonly emit null for "nothing to report", so null and missing are treated alike.
  feeInr: z.number().finite().positive().nullish().transform((v) => v ?? null),
  currency: z.string().nullish().transform((v) => v || "INR"),
  conditions: z.array(z.object({ type: ConditionType, excerpt: z.string().max(500) })).nullish().transform((v) => v ?? []),
  optOut: z.boolean().nullish().transform((v) => v ?? false),
  evidence: z.string().nullish().transform((v) => (v ?? "").slice(0, 500)),
});
export type Facts = z.infer<typeof FactsSchema>;

export type Outcome = "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";

export interface NegotiationState {
  standardPaise: number;
  maxPaise: number;
  offerPaise: number;
  responses: number; // automated negotiation responses used (clarify, commitment request, max counter)
  clarifications: number;
  counteredAtMax: boolean;
  suppressed: boolean;
  outcome: Outcome | null;
  confirmedPaise: number | null;
}

export type Action =
  | { kind: "SUPPRESS" }
  | { kind: "CONFIRM"; feePaise: number }
  | { kind: "REQUEST_COMMITMENT"; feePaise: number }
  | { kind: "COUNTER_MAX"; feePaise: number }
  | { kind: "CLARIFY" }
  | { kind: "DECLINE" }
  | { kind: "ESCALATE"; reason: string; question: string }
  | { kind: "NONE" };

export interface Decision { action: Action; state: NegotiationState }

export const toPaise = (inr: number) => Math.round(inr * 100);

export function initialState(standardPaise: number, maxPaise: number): NegotiationState {
  return {
    standardPaise, maxPaise, offerPaise: standardPaise, responses: 0, clarifications: 0,
    counteredAtMax: false, suppressed: false, outcome: null, confirmedPaise: null,
  };
}

const finish = (s: NegotiationState, outcome: Outcome, patch: Partial<NegotiationState> = {}): NegotiationState =>
  ({ ...s, ...patch, outcome });

const LIMIT_Q = "Automated negotiation limit reached. Please take over this conversation.";

/** Pure rule engine. Priority: opt-out > conditions > refusal > fee logic > ambiguity. */
export function decide(prev: NegotiationState, facts: Facts): Decision {
  const s = { ...prev };
  if (s.suppressed || s.outcome) return { action: { kind: "NONE" }, state: s }; // terminal: never silently reopen

  if (facts.optOut) {
    return { action: { kind: "SUPPRESS" }, state: finish(s, "DECLINED", { suppressed: true }) };
  }
  if (facts.feeInr !== null && facts.currency.toUpperCase() !== "INR") {
    return escalate(s, "currency", `Creator quoted a fee in ${facts.currency}. How should this be handled?`);
  }
  if (facts.conditions.length > 0) {
    const c = facts.conditions[0];
    return escalate(s, c.type, `Creator raised ${c.type.replace(/_/g, " ")}: "${c.excerpt}". Approve, reject, or renegotiate?`);
  }
  if (facts.intent === "decline") return { action: { kind: "DECLINE" }, state: finish(s, "DECLINED") };

  const fee = facts.feeInr === null ? null : toPaise(facts.feeInr);

  if (facts.intent === "accept") {
    const target = fee ?? s.offerPaise; // contextual acceptance of the current offer
    if (target > s.maxPaise) return aboveMax(s);
    if (target >= s.standardPaise) return confirm(s, target);
    return confirm(s, s.standardPaise);
  }
  if (facts.intent === "state_rate") {
    if (fee === null) return clarify(s);
    if (fee > s.maxPaise) return aboveMax(s);
    // A stated rate is never a yes. At or below standard we still pay the standard fee, so ask for an explicit yes to that.
    const ask = Math.max(fee, s.standardPaise);
    if (s.responses + 1 > MAX_AUTOMATED_RESPONSES) return escalate(s, "negotiation_limit", LIMIT_Q);
    return {
      action: { kind: "REQUEST_COMMITMENT", feePaise: ask },
      state: { ...s, offerPaise: ask, responses: s.responses + 1 },
    };
  }
  return clarify(s);
}

function confirm(s: NegotiationState, fee: number): Decision {
  return {
    action: { kind: "CONFIRM", feePaise: fee },
    state: finish(s, "CONFIRMED", { confirmedPaise: fee, offerPaise: fee }),
  };
}

function aboveMax(s: NegotiationState): Decision {
  if (s.counteredAtMax) return { action: { kind: "DECLINE" }, state: finish(s, "DECLINED") };
  if (s.responses + 1 > MAX_AUTOMATED_RESPONSES) return escalate(s, "negotiation_limit", LIMIT_Q);
  return {
    action: { kind: "COUNTER_MAX", feePaise: s.maxPaise },
    state: { ...s, counteredAtMax: true, offerPaise: s.maxPaise, responses: s.responses + 1 },
  };
}

function clarify(s: NegotiationState): Decision {
  if (s.clarifications >= 1) return { action: { kind: "DECLINE" }, state: finish(s, "DECLINED") };
  if (s.responses + 1 > MAX_AUTOMATED_RESPONSES) return escalate(s, "negotiation_limit", LIMIT_Q);
  return { action: { kind: "CLARIFY" }, state: { ...s, clarifications: 1, responses: s.responses + 1 } };
}

function escalate(s: NegotiationState, reason: string, question: string): Decision {
  return { action: { kind: "ESCALATE", reason, question }, state: finish(s, "ESCALATED") };
}

/** Silence at cutoff: unanswered conversations become NO_RESPONSE; terminal states are kept. */
export function finalizeSilence(s: NegotiationState): NegotiationState {
  return s.outcome ? s : finish(s, "NO_RESPONSE");
}

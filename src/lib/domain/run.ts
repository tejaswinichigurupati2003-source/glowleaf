import { decide, finalizeSilence, type Facts, type NegotiationState, type Outcome } from "./engine";

export const REMINDER_AFTER_MIN = 60;
export const WINDOW_MIN = 120;

export interface InvView {
  inviteId: string; creatorName: string; creatorEmail: string; managerEmail: string;
  campaign: string; product: string; deliverables: string; postDeadline: string;
  state: NegotiationState; hasReplied: boolean; reminderSent: boolean; initialSent: boolean;
  threadId: string | null;
}
export interface Intent {
  purpose: "creator" | "escalation"; kind: string; to: string; subject: string; body: string; key: string;
}
export interface Inbound {
  id: string; threadId: string | null; from: string; body: string; autoSubmitted?: boolean; receivedAt: Date;
}
export interface Step { state: NegotiationState; intents: Intent[]; hasReplied?: boolean; reminderSent?: boolean }

const inr = (paise: number) => `INR ${(paise / 100).toLocaleString("en-IN")}`;
const hello = (i: InvView) => `Hi ${i.creatorName.split(" ")[0]},\n\n`;
const sign = "\n\nThanks,\nGlowleaf Creator Partnerships";
const terms = (i: InvView) =>
  `Campaign: ${i.campaign} (${i.product})\nDeliverables: ${i.deliverables}\nPost by: ${i.postDeadline}`;

export const subjects = {
  creator: (i: InvView, s: string) => `[${i.inviteId}] ${s}`,
  escalation: (i: InvView) => `ESCALATION [${i.inviteId}]`,
  summary: "Creator outreach summary",
};

export function initialOutreach(i: InvView): Intent {
  return {
    purpose: "creator", kind: "initial", to: i.creatorEmail, key: `${i.inviteId}:initial`,
    subject: subjects.creator(i, `Collaboration invitation: ${i.campaign}`),
    body: `${hello(i)}We would love to work with you on ${i.product}.\n\n${terms(i)}\nFee offered: ${inr(i.state.standardPaise)}\n\nIf this works, please reply with a clear yes to the fee above. If you would like different terms, tell us what you have in mind.${sign}`,
  };
}

const creatorMail = (i: InvView, kind: string, subject: string, text: string, n: number): Intent => ({
  purpose: "creator", kind, to: i.creatorEmail, key: `${i.inviteId}:${kind}:${n}`,
  subject: subjects.creator(i, subject), body: hello(i) + text + sign,
});

/** Match a reply to a tracked conversation by stored thread reference AND expected sender, never subject alone. */
export function matchesConversation(i: InvView, m: Inbound): boolean {
  return !!i.threadId && m.threadId === i.threadId && m.from.trim().toLowerCase() === i.creatorEmail.toLowerCase();
}

/** Drop quoted history so an old acceptance quoted under a new refusal is not re-read. */
export function stripQuoted(body: string): string {
  const out: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (/^>/.test(line) || /^On .+wrote:\s*$/i.test(line) || /^-{2,}\s*Original Message/i.test(line) || /^From:\s.+/.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

/** Apply one interpreted inbound message. Terminal states never reopen. */
export function applyReply(i: InvView, facts: Facts, n: number): Step {
  const { action, state } = decide(i.state, facts);
  const intents: Intent[] = [];
  switch (action.kind) {
    case "CONFIRM":
      intents.push(creatorMail(i, "confirmation", "Confirmed", `Thank you, we have you confirmed at ${inr(action.feePaise)}.\n\n${terms(i)}`, n)); break;
    case "REQUEST_COMMITMENT":
      intents.push(creatorMail(i, "commitment", "Please confirm the fee", `We can agree to ${inr(action.feePaise)} for the terms below. Please reply with a clear yes to confirm.\n\n${terms(i)}`, n)); break;
    case "COUNTER_MAX":
      intents.push(creatorMail(i, "counter", "Our best offer", `The most we can offer for these terms is ${inr(action.feePaise)}. Please reply with a clear yes if that works.\n\n${terms(i)}`, n)); break;
    case "CLARIFY":
      intents.push(creatorMail(i, "clarification", "Quick clarification", `Thanks for your reply. To confirm, are you happy to proceed at ${inr(i.state.offerPaise)} for the terms below? Please reply yes or no.\n\n${terms(i)}`, n)); break;
    case "DECLINE":
      intents.push(creatorMail(i, "decline", "Thank you", "Thank you for your time. We are unable to proceed on these terms, and we will not follow up further.", n)); break;
    case "ESCALATE":
      intents.push({
        purpose: "escalation", kind: "escalation", to: i.managerEmail, key: `${i.inviteId}:escalation`,
        subject: subjects.escalation(i),
        body: `Invitation ${i.inviteId} (${i.creatorName}) needs your decision.\n\nRequest: ${action.reason}\nCreator wrote: "${facts.evidence}"\nCurrent offer: ${inr(i.state.offerPaise)}\nQuestion: ${action.question}\n\n${terms(i)}`,
      }); break;
    default: break; // SUPPRESS and NONE send nothing
  }
  return { state, intents, hasReplied: true };
}

/** Timer evaluation at a given elapsed time. Reminder only for creators who never replied. */
export function applyTimer(i: InvView, elapsedMin: number, n = 0): Step {
  const s = i.state;
  if (s.outcome || s.suppressed) return { state: s, intents: [] };
  if (elapsedMin >= WINDOW_MIN) return { state: finalizeSilence(s), intents: [] };
  if (elapsedMin >= REMINDER_AFTER_MIN && i.initialSent && !i.hasReplied && !i.reminderSent) {
    return {
      state: s, reminderSent: true,
      intents: [creatorMail(i, "reminder", "Reminder", `Just a reminder about our invitation. If you are interested, please reply with a clear yes to ${inr(s.offerPaise)}.\n\n${terms(i)}`, n)],
    };
  }
  return { state: s, intents: [] };
}

export interface SummaryRow { inviteId: string; outcome: Outcome; confirmedPaise: number | null; campaign: string; managerEmail: string }

/** One summary per campaign and manager. Fees are in whole rupees as specified. */
export function buildSummaries(rows: SummaryRow[]) {
  const groups = new Map<string, SummaryRow[]>();
  for (const r of rows) {
    const k = `${r.campaign}\u0000${r.managerEmail}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((g) => ({
    to: g[0].managerEmail, campaign: g[0].campaign, subject: subjects.summary,
    key: `summary:${g[0].campaign}:${g[0].managerEmail}`,
    body: g.map((r) => `${r.inviteId} | ${r.outcome} | ${r.outcome === "CONFIRMED" && r.confirmedPaise ? r.confirmedPaise / 100 : "-"}`).join("\n"),
  }));
}

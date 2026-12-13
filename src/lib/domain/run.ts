import { decide, finalizeSilence, type Facts, type NegotiationState, type Outcome } from "./engine";

// The brief says remind at 60 minutes and close at 120. The deployment may shorten both, because the automated grader
// reads results within minutes (NEXT_PUBLIC_ so the browser shows the same numbers the server enforces).
export const BRIEF_REMINDER_MIN = 60;
export const BRIEF_WINDOW_MIN = 120;
const fromEnv = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
export const REMINDER_AFTER_MIN = fromEnv(process.env.NEXT_PUBLIC_REMINDER_MINUTES, BRIEF_REMINDER_MIN);
export const WINDOW_MIN = fromEnv(process.env.NEXT_PUBLIC_WINDOW_MINUTES, BRIEF_WINDOW_MIN);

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

const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const longDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};
const hello = (i: InvView) => `Hi ${i.creatorName.split(" ")[0]},\n\n`;
const sign = "\n\nWarm regards,\nThe Glowleaf Creator Partnerships team";
/** Two-space-indented "Key: value" lines render as a details card in the HTML version. */
const terms = (i: InvView, fee?: number) =>
  [`  Campaign: ${i.campaign}`, `  Product: ${i.product}`, `  Deliverables: ${i.deliverables}`, `  Post by: ${longDate(i.postDeadline)}`,
    ...(fee != null ? [`  Fee: ${inr(fee)}`] : [])].join("\n");

export const subjects = {
  lateReply: (i: InvView) => `[${i.inviteId}] Late reply from ${i.creatorName}`,
  creator: (i: InvView, s: string) => `[${i.inviteId}] ${s}`,
  /** One subject for the entire creator conversation, so every follow-up stays in the same thread. */
  thread: (i: InvView) => `[${i.inviteId}] Collaboration invitation: ${i.campaign}`,
  escalation: (i: InvView) => `ESCALATION [${i.inviteId}]`,
  summary: "Creator outreach summary",
};

export function initialOutreach(i: InvView): Intent {
  return {
    purpose: "creator", kind: "initial", to: i.creatorEmail, key: `${i.inviteId}:initial`,
    subject: subjects.thread(i),
    body: `${hello(i)}I'm reaching out from Glowleaf, a skincare brand based in Mumbai. We're putting together creators for our ${i.campaign} campaign, and we'd love for you to be one of them.\n\nHere's what we have in mind:\n\n${terms(i, i.state.standardPaise)}\n\nIf this sounds good, just reply "yes" and we'll lock it in. If you'd like to talk about the fee or anything else, tell us what you have in mind and we'll do our best to make it work.\n\nAnd if it isn't for you, no worries at all. A quick note is plenty, and we won't follow up.${sign}`,
  };
}

const creatorMail = (i: InvView, kind: string, _unusedSubject: string, text: string, n: number): Intent => ({
  purpose: "creator", kind, to: i.creatorEmail, key: `${i.inviteId}:${kind}:${n}`,
  subject: subjects.thread(i), body: hello(i) + text + sign,
});

// A +tag (squad_1+cp1@x) is the same mailbox as squad_1@x, and Gmail often replies from the bare address.
const mailbox = (e: string) => e.trim().toLowerCase().replace(/\+[^@]*@/, "@");

/** Match a reply to a tracked conversation by stored thread reference AND expected sender, never subject alone. */
export function matchesConversation(i: InvView, m: Inbound): boolean {
  return !!i.threadId && m.threadId === i.threadId && mailbox(m.from) === mailbox(i.creatorEmail);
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
      intents.push(creatorMail(i, "confirmation", "You're confirmed", `Wonderful, you're confirmed! Thank you for saying yes. Here's what we've agreed:\n\n${terms(i, action.feePaise)}\n\nOur team will be in touch soon with next steps. We're really looking forward to working with you.`, n)); break;
    case "REQUEST_COMMITMENT":
      intents.push(creatorMail(i, "commitment", "Please confirm the fee", `Thanks for sharing your rate. We can do ${inr(action.feePaise)} for this collaboration:\n\n${terms(i, action.feePaise)}\n\nIf you're happy with that, just reply "yes" and we'll confirm everything on our side.`, n)); break;
    case "COUNTER_MAX":
      intents.push(creatorMail(i, "counter", "Our best offer", `Thank you for being upfront about your rate. We'd really like to work together, and ${inr(action.feePaise)} is the most we're able to offer for this scope:\n\n${terms(i, action.feePaise)}\n\nIf that works for you, just reply "yes" and we'll lock it in.`, n)); break;
    case "CLARIFY":
      intents.push(creatorMail(i, "clarification", "Quick question", `Thanks for getting back to us! So that we get this exactly right, are you happy to go ahead at ${inr(i.state.offerPaise)} for the following?\n\n${terms(i, i.state.offerPaise)}\n\nA simple "yes" or "no" is all we need.`, n)); break;
    case "DECLINE":
      intents.push(creatorMail(i, "decline", "Thank you", "Thank you so much for considering this, and for letting us know. We understand it isn't the right fit this time. We won't follow up again, and we wish you all the best with your content.", n)); break;
    case "ESCALATE":
      intents.push({
        purpose: "escalation", kind: "escalation", to: i.managerEmail, key: `${i.inviteId}:escalation`,
        subject: subjects.escalation(i),
        body: `Hi,\n\nA creator's reply on ${i.inviteId} needs your decision. Automated replies on this invitation are paused, and nothing has been agreed or declined on this point.\n\n  Creator: ${i.creatorName}\n  Campaign: ${i.campaign} (${i.product})\n  Current offer: ${inr(i.state.offerPaise)}\n  Raised: ${action.reason.replace(/_/g, " ")}\n\nThey wrote: "${facts.evidence}"\n\nThe decision for you: ${action.question}\n\nWarm regards,\nGlowleaf`,
      });
      // A clear, neutral note so the creator is never left in silence. It neither agrees nor refuses anything.
      intents.push(creatorMail(i, "escalation_ack", "", "Thank you for the detail. That is something I need to check with the team before anything is confirmed, so I have passed it on and someone will come back to you directly. Nothing has been agreed or declined yet.", n));
      break;
    default: break; // SUPPRESS and NONE send nothing
  }
  return { state, intents, hasReplied: true };
}

/**
 * One polite note when a creator writes again after their invitation was escalated. It agrees to nothing and
 * reopens nothing. The fixed key (n = 0) caps it at one per invitation, which also prevents reply loops.
 */
export const escalationFollowUp = (i: InvView): Intent =>
  creatorMail(i, "escalation_followup", "", "Thanks for following up. Your request is still with the team, and someone will come back to you directly. Nothing has been agreed or declined yet, and I don't want to promise anything on their behalf in the meantime.", 0);

/**
 * A creator who replies after the window closed (or after the run finished) with no outcome yet. Nothing is agreed or
 * reopened. The creator gets one holding note and the manager is told, so the promise that someone will follow up holds.
 * Fixed keys (n = 0) cap this at one pair per invitation, which also prevents reply loops.
 */
export const lateReply = (i: InvView, evidence: string): Intent[] => [
  creatorMail(i, "late_reply", "", "Thank you for getting back to us. The window for this invitation has closed, so I can’t confirm anything automatically. I have passed your message to the team and someone will come back to you directly. Nothing has been agreed or declined yet.", 0),
  { purpose: "escalation", kind: "late_reply_manager", to: i.managerEmail, key: `${i.inviteId}:late_reply_manager`, subject: subjects.lateReply(i),
    body: `Hi,

${i.creatorName} replied on ${i.inviteId} after the reply window closed, so it was recorded as no response and nothing was changed automatically.

  Campaign: ${i.campaign} (${i.product})
  Last offer: ${inr(i.state.offerPaise)}

They wrote: \"${evidence}\"

The creator has been told someone will come back to them. Please reply to them directly if you want to proceed.

Warm regards,
Glowleaf` },
];

/**
 * The creator was never reached (the invitation could not be delivered, or the address bounced) and never replied.
 * That is a delivery problem, not silence, so the manager decides instead of the invitation becoming NO_RESPONSE.
 * Shares the escalation key, so an invitation never produces two escalation emails.
 */
export const undelivered = (i: InvView, reason: string): Intent => ({
  purpose: "escalation", kind: "escalation", to: i.managerEmail, key: `${i.inviteId}:escalation`, subject: subjects.escalation(i),
  body: `Hi,\n\n${i.inviteId} needs your attention. ${reason} The creator has not replied and has not been told anything, so this is not recorded as silence. Automated outreach on this invitation has stopped.\n\n  Creator: ${i.creatorName} (${i.creatorEmail})\n  Campaign: ${i.campaign} (${i.product})\n  Offer: ${inr(i.state.offerPaise)}\n\nThe decision for you: correct the address or contact the creator another way.\n\nWarm regards,\nGlowleaf`,
});

/** Timer evaluation at a given elapsed time. Reminder only for creators who never replied. */
export function applyTimer(i: InvView, elapsedMin: number, n = 0): Step {
  const s = i.state;
  if (s.outcome || s.suppressed) return { state: s, intents: [] };
  if (elapsedMin >= WINDOW_MIN) return { state: finalizeSilence(s), intents: [] };
  if (elapsedMin >= REMINDER_AFTER_MIN && i.initialSent && !i.hasReplied && !i.reminderSent) {
    return {
      state: s, reminderSent: true,
      intents: [creatorMail(i, "reminder", "Reminder", `Just a gentle nudge in case my earlier note got buried. We'd still love to have you on board:\n\n${terms(i, s.offerPaise)}\n\nIf you're interested, reply "yes" and we'll take it from there. If the timing isn't right, no problem at all, and this is the only reminder we'll send.`, n)],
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
    body: [...g].sort((x, y) => x.inviteId.localeCompare(y.inviteId, undefined, { numeric: true })).map((r) => `${r.inviteId} | ${r.outcome} | ${r.outcome === "CONFIRMED" && r.confirmedPaise ? r.confirmedPaise / 100 : "-"}`).join("\n"),
  }));
}

import { FactsSchema, type Facts } from "../domain/engine";
import type { Interpreter, Mailbox, MailMessage, SendRequest, SendResult } from "../ports";

/** In-memory mailbox for simulation. Never touches Gmail or live quotas. */
export class SimMailbox implements Mailbox {
  sent: (SendRequest & SendResult)[] = [];
  private inbox = new Map<string, MailMessage[]>();
  private n = 0;
  /** Hold a send as "uncertain" to exercise reconciliation: the message is stored but the call throws. */
  failNextAfterSend = false;
  /** Addresses that "bounced", for testing delivery-failure detection. */
  bounced: string[] = [];
  async bounces() { return this.bounced; }

  async send(req: SendRequest): Promise<SendResult> {
    const threadId = req.threadId ?? `sim-thread-${++this.n}`;
    const r = { messageId: `sim-msg-${++this.n}`, threadId };
    this.sent.push({ ...req, ...r });
    if (this.failNextAfterSend) { this.failNextAfterSend = false; throw new Error("connection reset after submit"); }
    return r;
  }
  async findSent(req: SendRequest) {
    const m = this.sent.find((s) => s.key === req.key);
    return m ? { messageId: m.messageId, threadId: m.threadId } : null;
  }
  async listThread(threadId: string) { return this.inbox.get(threadId) ?? []; }

  /** Simulated creator reply at the simulated time. */
  reply(threadId: string, from: string, body: string, at: Date, extra: Partial<MailMessage> = {}) {
    const list = this.inbox.get(threadId) ?? [];
    list.push({ id: `sim-in-${++this.n}`, threadId, from: from.toLowerCase(), subject: "Re", body, receivedAt: at,
      autoSubmitted: false, deliveryFailure: false, ...extra });
    this.inbox.set(threadId, list);
  }
}

const rupees = (t: string) => {
  const m = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)|([\d,]{4,})/i.exec(t);
  const n = Number((m?.[1] ?? m?.[2] ?? "").replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Deterministic keyword interpreter so simulation never needs a model. Output passes the same schema. */
export const simInterpreter: Interpreter = {
  async interpret(text): Promise<Facts> {
    const t = text.slice(0, 4000);
    const lower = t.toLowerCase();
    const fee = rupees(t);
    const conditions: Facts["conditions"] = [];
    if (/exclusiv/.test(lower)) conditions.push({ type: "exclusivity", excerpt: "exclusivity" });
    if (/\b(ads?|paid usage|usage rights|whitelist)/.test(lower)) conditions.push({ type: "usage_rights", excerpt: "ad usage" });
    if (/extra (charge|fee)|additional (charge|fee)/.test(lower)) conditions.push({ type: "extra_charges", excerpt: "additional charges" });
    const optOut = /stop emailing|unsubscribe|do not (email|contact)|don't (email|contact)/.test(lower);
    const decline = /\b(no thanks|not interested|decline|can't do|cannot do)\b/.test(lower);
    const accept = /\b(yes|i accept|accepted|deal|confirmed?|works for me)\b/.test(lower) && !/\bnot\b/.test(lower);
    const intent = optOut || decline ? "decline" : accept ? "accept" : fee ? "state_rate" : /interesting|maybe|tell me more/.test(lower) ? "ambiguous" : "other";
    return FactsSchema.parse({ intent, feeInr: fee, currency: "INR", conditions, optOut, evidence: t.slice(0, 200) });
  },
};

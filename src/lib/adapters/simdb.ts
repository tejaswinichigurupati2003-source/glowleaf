import { and, asc, eq } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import type { Mailbox, MailMessage, SendRequest, SendResult } from "../ports";

const { simMail } = schema;

/** DB-backed simulation mailbox, scoped to one run. Never touches Gmail or live quotas. */
export function dbSimMailbox(db: DB, runId: string, clock: () => Date): Mailbox & {
  reply(threadId: string, from: string, body: string, at?: Date): Promise<void>;
} {
  return {
    async send(req: SendRequest): Promise<SendResult> {
      const prior = await this.findSent(req);
      if (prior) return prior;
      const messageId = crypto.randomUUID();
      const threadId = req.threadId ?? `sim-${crypto.randomUUID()}`;
      await db.insert(simMail).values({ runId, threadId, direction: "sent", messageId, key: req.key, toEmail: req.to, subject: req.subject, body: req.body, at: clock() });
      return { messageId, threadId };
    },
    async findSent(req) {
      const r = (await db.select().from(simMail).where(and(eq(simMail.runId, runId), eq(simMail.direction, "sent"), eq(simMail.key, req.key))).limit(1))[0];
      return r ? { messageId: r.messageId, threadId: r.threadId } : null;
    },
    async listThread(threadId): Promise<MailMessage[]> {
      const rows = await db.select().from(simMail).where(and(eq(simMail.runId, runId), eq(simMail.threadId, threadId), eq(simMail.direction, "inbox"))).orderBy(asc(simMail.at));
      return rows.map((r) => ({ id: r.messageId, threadId, from: (r.fromEmail ?? "").toLowerCase(), subject: r.subject, body: r.body,
        receivedAt: r.at, autoSubmitted: false, deliveryFailure: false }));
    },
    async reply(threadId, from, body, at = clock()) {
      await db.insert(simMail).values({ runId, threadId, direction: "inbox", messageId: crypto.randomUUID(), fromEmail: from, subject: "Re", body, at });
    },
  };
}

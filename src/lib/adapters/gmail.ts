import { createHash, randomBytes } from "node:crypto";
import { google } from "googleapis";
import { renderEmailHtml } from "../domain/emailHtml";
import { AdapterError, type Mailbox, type MailMessage, type SendRequest, type SendResult } from "../ports";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export const oauthClient = () =>
  new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);

/** Strip CR/LF so header values cannot inject additional headers. */
const header = (v: string) => v.replace(/[\r\n]+/g, " ").trim();

/** Opaque per-message reference stored in a header, so a send can be reconciled exactly (subjects repeat inside a thread). */
const refOf = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const b64 = (s: string) => wrap76(Buffer.from(s, "utf8").toString("base64"));

/**
 * Creator mail is a one-to-one negotiation, so it is sent as plain personal text with a display name and no
 * bulk-mail markers (HTML template, List-Unsubscribe): those push mail to Promotions, Updates or Spam, which is
 * where templated messages from a new sender end up. Internal mail to managers is multipart with a branded HTML
 * version, since managers expect a readable report.
 */
export function buildRaw(req: SendRequest, from: string, fromName = process.env.SENDER_NAME ?? "Glowleaf Creator Partnerships"): string {
  const subject = `=?UTF-8?B?${Buffer.from(header(req.subject)).toString("base64")}?=`;
  const name = header(fromName).replace(/["\\<>]/g, "");
  const base = [
    `From: "${name}" <${header(from)}>`, `To: ${header(req.to)}`, `Subject: ${subject}`,
    ...(req.inReplyTo ? [`In-Reply-To: ${header(req.inReplyTo)}`, `References: ${header(req.references ?? req.inReplyTo)}`] : []),
    `X-Glowleaf-Ref: ${refOf(req.key)}`, "MIME-Version: 1.0",
  ];
  if (req.kind === "creator") {
    const mime = [...base, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(req.body), ""].join("\r\n");
    return Buffer.from(mime).toString("base64url");
  }
  const boundary = `glowleaf-${randomBytes(12).toString("hex")}`;
  const headers = [...base, `Reply-To: ${header(from)}`, `Content-Type: multipart/alternative; boundary="${boundary}"`];
  const part = (type: string, body: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", b64(body)].join("\r\n");
  const mime = [...headers, "", part("text/plain", req.body), part("text/html", renderEmailHtml(req.body)), `--${boundary}--`, ""].join("\r\n");
  return Buffer.from(mime).toString("base64url");
}

type Part = { mimeType?: string | null; body?: { data?: string | null } | null; parts?: Part[] | null };
const textOf = (p: Part | undefined): string =>
  !p ? "" : p.mimeType === "text/plain" && p.body?.data ? Buffer.from(p.body.data, "base64url").toString("utf8") : (p.parts ?? []).map(textOf).join("\n");

export function classify(e: unknown): AdapterError {
  const err = e as { code?: number | string; status?: number; message?: string; response?: { data?: { error?: string } } };
  const status = Number(err.status ?? err.code);
  const msg = err.message ?? "Gmail request failed";
  if (err.response?.data?.error === "invalid_grant" || status === 401) return new AdapterError("auth", "Gmail authorization was revoked or expired. Reconnect Gmail.");
  if (status === 429 || status >= 500) return new AdapterError("transient", msg);
  if (status === 400 || status === 403 || status === 404) return new AdapterError("permanent", msg);
  return new AdapterError("uncertain", msg); // network drop after submit: delivery unknown
}

/** Gmail mailbox adapter built from a stored refresh token. */
export function gmailMailbox(refreshToken: string, senderEmail: string): Mailbox {
  const auth = oauthClient();
  auth.setCredentials({ refresh_token: refreshToken });
  const gmail = google.gmail({ version: "v1", auth });
  /** Reply to the newest message in the thread so every mail client keeps the conversation together. */
  const threading = async (threadId: string): Promise<{ inReplyTo?: string; references?: string }> => {
    try {
      const t = await gmail.users.threads.get({ userId: "me", id: threadId, format: "metadata", metadataHeaders: ["Message-ID", "References"] });
      const last = t.data.messages?.at(-1);
      const h = (n: string) => last?.payload?.headers?.find((x) => x.name?.toLowerCase() === n)?.value ?? "";
      const id = h("message-id");
      return id ? { inReplyTo: id, references: [h("references"), id].filter(Boolean).join(" ") } : {};
    } catch { return {}; } // a thread lookup failure must not block the send
  };
  return {
    async send(req): Promise<SendResult> {
      try {
        const threaded = req.threadId ? { ...req, ...(await threading(req.threadId)) } : req;
        const r = await gmail.users.messages.send({
          userId: "me", requestBody: { raw: buildRaw(threaded, senderEmail), threadId: req.threadId ?? undefined },
        });
        return { messageId: r.data.id!, threadId: r.data.threadId! };
      } catch (e) { throw classify(e); }
    },
    async findSent(req) {
      try {
        const ref = refOf(req.key);
        const hasRef = (m: { payload?: { headers?: { name?: string | null; value?: string | null }[] | null } | null }) =>
          !!m.payload?.headers?.some((h) => h.name?.toLowerCase() === "x-glowleaf-ref" && h.value === ref);
        if (req.threadId) {
          const t = await gmail.users.threads.get({ userId: "me", id: req.threadId, format: "metadata", metadataHeaders: ["X-Glowleaf-Ref"] });
          const m = t.data.messages?.find(hasRef);
          return m ? { messageId: m.id!, threadId: req.threadId } : null;
        }
        // No thread yet (initial send): look through recent sent mail to this recipient for the exact reference.
        const to = req.to.replace(/["\\\s]/g, "");
        const q = await gmail.users.messages.list({ userId: "me", q: `in:sent to:${to} newer_than:2d`, maxResults: 10 });
        for (const x of q.data.messages ?? []) {
          const g = await gmail.users.messages.get({ userId: "me", id: x.id!, format: "metadata", metadataHeaders: ["X-Glowleaf-Ref"] });
          if (hasRef(g.data)) return { messageId: g.data.id!, threadId: g.data.threadId! };
        }
        return null;
      } catch (e) { throw classify(e); }
    },
    async listThread(threadId): Promise<MailMessage[]> {
      try {
        const t = await gmail.users.threads.get({ userId: "me", id: threadId, format: "full" });
        return (t.data.messages ?? []).map((m) => {
          const h = (n: string) => m.payload?.headers?.find((x) => x.name?.toLowerCase() === n)?.value ?? "";
          const from = /<([^>]+)>/.exec(h("from"))?.[1] ?? h("from");
          const single = m.payload?.body?.data ? Buffer.from(m.payload.body.data, "base64url").toString("utf8") : "";
          return {
            id: m.id!, threadId, from: from.toLowerCase(), subject: h("subject"),
            body: textOf(m.payload as Part) || single, // handles nested multipart replies (attachments, signatures)
            receivedAt: new Date(Number(m.internalDate)),
            autoSubmitted: !!h("auto-submitted") && h("auto-submitted") !== "no",
            deliveryFailure: /mailer-daemon|postmaster/i.test(from),
          };
        });
      } catch (e) { throw classify(e); }
    },
    async bounces(since: Date) {
      try {
        const q = await gmail.users.messages.list({ userId: "me", q: `from:(mailer-daemon OR postmaster) after:${Math.floor(since.getTime() / 1000)}`, maxResults: 20 });
        const out = new Set<string>();
        for (const m of q.data.messages ?? []) {
          const g = await gmail.users.messages.get({ userId: "me", id: m.id!, format: "full" });
          const failed = g.data.payload?.headers?.find((x) => x.name?.toLowerCase() === "x-failed-recipients")?.value;
          const found = failed ? failed.split(",") : (textOf(g.data.payload as Part).match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []);
          for (const a of found) out.add(a.trim().toLowerCase());
        }
        out.delete(senderEmail.toLowerCase());
        return [...out];
      } catch (e) { throw classify(e); }
    },
  };
}

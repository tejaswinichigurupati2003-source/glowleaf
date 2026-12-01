import { google } from "googleapis";
import { AdapterError, type Mailbox, type MailMessage, type SendRequest, type SendResult } from "../ports";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export const oauthClient = () =>
  new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);

/** Strip CR/LF so header values cannot inject additional headers. */
const header = (v: string) => v.replace(/[\r\n]+/g, " ").trim();

export function buildRaw(req: SendRequest, from: string): string {
  const subject = `=?UTF-8?B?${Buffer.from(header(req.subject)).toString("base64")}?=`;
  const mime = [
    `From: ${header(from)}`, `To: ${header(req.to)}`, `Subject: ${subject}`,
    `X-Glowleaf-Key: ${header(req.key)}`,
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    Buffer.from(req.body).toString("base64"),
  ].join("\r\n");
  return Buffer.from(mime).toString("base64url");
}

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
  return {
    async send(req): Promise<SendResult> {
      try {
        const r = await gmail.users.messages.send({
          userId: "me", requestBody: { raw: buildRaw(req, senderEmail), threadId: req.threadId ?? undefined },
        });
        return { messageId: r.data.id!, threadId: r.data.threadId! };
      } catch (e) { throw classify(e); }
    },
    async findSent(req) {
      try {
        const esc = (s: string) => s.replace(/["\\]/g, "");
        const q = await gmail.users.messages.list({ userId: "me", q: `in:sent to:${esc(req.to)} subject:"${esc(req.subject)}" newer_than:2d`, maxResults: 1 });
        const m = q.data.messages?.[0];
        return m ? { messageId: m.id!, threadId: m.threadId! } : null;
      } catch (e) { throw classify(e); }
    },
    async listThread(threadId): Promise<MailMessage[]> {
      try {
        const t = await gmail.users.threads.get({ userId: "me", id: threadId, format: "full" });
        return (t.data.messages ?? []).map((m) => {
          const h = (n: string) => m.payload?.headers?.find((x) => x.name?.toLowerCase() === n)?.value ?? "";
          const from = /<([^>]+)>/.exec(h("from"))?.[1] ?? h("from");
          const part = m.payload?.parts?.find((p) => p.mimeType === "text/plain") ?? m.payload;
          const data = part?.body?.data ?? "";
          return {
            id: m.id!, threadId, from: from.toLowerCase(), subject: h("subject"),
            body: Buffer.from(data, "base64url").toString("utf8"),
            receivedAt: new Date(Number(m.internalDate)),
            autoSubmitted: !!h("auto-submitted") && h("auto-submitted") !== "no",
            deliveryFailure: /mailer-daemon|postmaster/i.test(from),
          };
        });
      } catch (e) { throw classify(e); }
    },
  };
}

import { createCipheriv, createDecipheriv, randomBytes, createHmac, createHash, timingSafeEqual } from "node:crypto";

const key = (b64 = process.env.TOKEN_ENCRYPTION_KEY) => {
  const k = Buffer.from(b64 ?? "", "base64");
  if (k.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return k;
};

/** AES-256-GCM, output: base64(iv | tag | ciphertext). */
export function encrypt(plain: string, k = key()): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function decrypt(blob: string, k = key()): string {
  const b = Buffer.from(blob, "base64");
  const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Signed, expiring token (used for OAuth state). */
export function sign(payload: string, secret = process.env.SESSION_SECRET ?? ""): string {
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}
export function verify(token: string, secret = process.env.SESSION_SECRET ?? ""): string | null {
  const i = token.lastIndexOf(".");
  if (i < 0 || !secret) return null;
  const payload = token.slice(0, i);
  return safeEqual(sign(payload, secret), token) ? payload : null;
}

import type { DB } from "../db/client";
import type { ValidationError } from "../domain/workbook";
import { limits } from "../config/readiness";
import { consumeQuota } from "./outbox";
import { gmailStatus, liveDeps } from "./runtime";

export type NotificationState = "sent" | "failed" | "unavailable" | "quota_blocked";

/** Attempts to email the uploader a validation report. Its outcome is exposed separately from validation itself. */
export async function sendErrorReport(db: DB, to: string, errors: ValidationError[]): Promise<NotificationState> {
  if ((await gmailStatus(db)).state !== "connected") return "unavailable";
  try {
    const ok = await consumeQuota(db, `report:${new Date().toISOString().slice(0, 10)}`, limits().reportEmailsPerDay, 86_400_000);
    if (!ok) return "quota_blocked";
    const d = await liveDeps(db);
    const lines = errors.slice(0, 100).map((e) => `${e.sheet} row ${e.row} ${e.field}: ${e.message}`).join("\n");
    await d.mailbox.send({ to, subject: "Creator outreach: workbook needs corrections", key: `errreport:${crypto.randomUUID()}`,
      body: `Your workbook was not accepted and no creator email was sent.\n\n${lines}` });
    return "sent";
  } catch { return "failed"; }
}

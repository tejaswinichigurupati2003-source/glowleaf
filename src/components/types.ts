import type { Outcome } from "./ui";

export interface Message { id: string; direction: "inbound" | "outbound"; kind: string; subject: string; body: string; at: string; decision: unknown }
export interface InvRow {
  id: string; inviteId: string; creatorName: string; creatorEmail: string; campaign: string; product: string; deliverables: string;
  postDeadline: string; managerEmail: string; standardPaise: number; maxPaise: number; offerPaise: number; confirmedPaise: number | null;
  outcome: Outcome | null; stage: string; nextAction: string | null; suppressed: boolean; responses: number; messages: Message[]; errors: string[];
}
export interface Failure {
  id: string; invitationId: string | null; operation: string; explanation: string; attempts: number; blocking: boolean;
  nextAction: string; correlationId: string; at: string;
}
export interface OutboxRow { id: string; invitationId: string | null; purpose: string; to: string; subject: string; status: string; attempts: number; lastError: string | null; at: string }
export interface RunDetail {
  run: {
    id: string; mode: "simulation" | "live"; status: "uploaded" | "starting" | "running" | "finalizing" | "completed" | "start_failed";
    startedAt: string | null; deadlineAt: string | null; heartbeatAt: string | null; simClock: string | null;
    businessCompletedAt: string | null; reportingCompletedAt: string | null; products: Record<string, string>; fallbackEmail: string; heartbeatStale: boolean;
  };
  counts: Record<Outcome | "OPEN", number>;
  invitations: InvRow[]; maxExposurePaise: number;
  sampleOutreach: { to: string; subject: string; body: string } | null;
  failures: Failure[]; outbox: OutboxRow[]; events: { type: string; at: string; invitationId: string | null }[];
  gmail: "pending" | "connected" | "reauth_required" | "wrong_mailbox";
  /** False when the viewer may read this campaign but not act on it (open view, someone else's run). */
  canAct?: boolean;
}
export interface SiteStatus { database: string; gmail: string; gemini: string; turnstile: string; liveEnabled: boolean }
export interface ValidationError { sheet: string; row: number; field: string; message: string }
export interface RunSummary {
  id: string; mode: "simulation" | "live"; status: string; createdAt: string; startedAt: string | null; deadlineAt: string | null; completedAt: string | null;
  campaigns: string[]; products: string[]; total: number;
  counts: { CONFIRMED: number; ESCALATED: number; DECLINED: number; NO_RESPONSE: number; OPEN: number };
  /** Whether this viewer may act on the campaign (start, retry, delete), as opposed to only reading it. */
  canAct: boolean;
  confirmedPaise: number; maxExposurePaise: number; replied: number; emailsSent: number; repliesReceived: number; needsAttention: number;
}

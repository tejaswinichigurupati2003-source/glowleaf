import { sql } from "drizzle-orm";
import {
  pgTable, text, integer, bigint, boolean, timestamp, jsonb, uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const ts = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ts("created_at").notNull().defaultNow();

/** Anonymous visitor capability. Only a hash of the server-issued secret is stored. */
export const visitors = pgTable("visitors", {
  id: id(), secretHash: text("secret_hash").notNull().unique(), ipHash: text("ip_hash").notNull(), createdAt: created(),
});

/** One uploaded workbook plus its explicit run. Terms are snapshotted at start. */
export const runs = pgTable("runs", {
  id: id(),
  visitorId: text("visitor_id").notNull().references(() => visitors.id),
  mode: text("mode", { enum: ["simulation", "live"] }).notNull(),
  status: text("status", { enum: ["uploaded", "starting", "running", "finalizing", "completed", "start_failed"] }).notNull().default("uploaded"),
  fallbackEmail: text("fallback_email").notNull(),
  products: jsonb("products").$type<Record<string, string>>().notNull(), // campaign -> product
  workflowRunId: text("workflow_run_id"),
  startedAt: ts("started_at"),
  deadlineAt: ts("deadline_at"),
  heartbeatAt: ts("heartbeat_at"),
  simClock: ts("sim_clock"), // isolated clock for simulation runs
  businessCompletedAt: ts("business_completed_at"),
  reportingCompletedAt: ts("reporting_completed_at"),
  createdAt: created(),
}, (t) => [index("runs_visitor_idx").on(t.visitorId), index("runs_status_idx").on(t.status)]);

export const invitations = pgTable("invitations", {
  id: id(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  inviteId: text("invite_id").notNull(),
  creatorId: text("creator_id").notNull(),
  creatorName: text("creator_name").notNull(),
  creatorEmail: text("creator_email").notNull(),
  campaign: text("campaign").notNull(),
  product: text("product").notNull(),
  deliverables: text("deliverables").notNull(),
  postDeadline: text("post_deadline").notNull(),
  managerEmail: text("manager_email").notNull(),
  // Snapshot of approved terms at run start
  standardPaise: bigint("standard_paise", { mode: "number" }).notNull(),
  maxPaise: bigint("max_paise", { mode: "number" }).notNull(),
  state: jsonb("state").notNull(), // NegotiationState
  stage: text("stage").notNull().default("INITIAL_PENDING"),
  outcome: text("outcome", { enum: ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] }),
  reminderSent: boolean("reminder_sent").notNull().default(false),
  hasReplied: boolean("has_replied").notNull().default(false),
  gmailThreadId: text("gmail_thread_id"),
  version: integer("version").notNull().default(0), // optimistic lock: serialize changes per invitation
  nextAction: text("next_action"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("inv_run_invite_uq").on(t.runId, t.inviteId)]);

export const messages = pgTable("messages", {
  id: id(),
  invitationId: text("invitation_id").notNull().references(() => invitations.id, { onDelete: "cascade" }),
  direction: text("direction", { enum: ["outbound", "inbound"] }).notNull(),
  kind: text("kind").notNull(), // initial | reminder | clarification | counter | commitment | confirmation | decline | reply
  gmailMessageId: text("gmail_message_id"),
  rfcMessageId: text("rfc_message_id"),
  fromEmail: text("from_email"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  receivedAt: ts("received_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
  decision: jsonb("decision"), // facts, action, evidence excerpt
}, (t) => [
  uniqueIndex("msg_gmail_uq").on(t.invitationId, t.gmailMessageId),
  index("msg_inv_idx").on(t.invitationId),
]);

/** Outgoing intent persisted before delivery; provider ids recorded afterward. */
export const outbox = pgTable("outbox", {
  id: id(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  invitationId: text("invitation_id").references(() => invitations.id, { onDelete: "cascade" }),
  purpose: text("purpose", { enum: ["creator", "escalation", "summary", "error_report"] }).notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status", { enum: ["pending", "sending", "sent", "uncertain", "failed", "quota_blocked", "cancelled"] }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  gmailMessageId: text("gmail_message_id"),
  gmailThreadId: text("gmail_thread_id"),
  lastError: text("last_error"),
  notBefore: ts("not_before"),
  sentAt: ts("sent_at"),
  createdAt: created(),
}, (t) => [index("outbox_status_idx").on(t.status)]);

/** Durable "Needs attention" queue. */
export const failures = pgTable("failures", {
  id: id(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  invitationId: text("invitation_id"),
  operation: text("operation").notNull(),
  explanation: text("explanation").notNull(), // safe to show
  attempts: integer("attempts").notNull().default(1),
  blocking: boolean("blocking").notNull().default(true),
  nextAction: text("next_action").notNull(),
  correlationId: text("correlation_id").notNull(),
  resolvedAt: ts("resolved_at"),
  createdAt: created(),
}, (t) => [index("failures_run_idx").on(t.runId)]);

/** Persistent suppression: survives uploads and re-imports. Scoped to the owning visitor's runs by email. */
export const suppressions = pgTable("suppressions", {
  email: text("email").primaryKey(), reason: text("reason").notNull(), createdAt: created(),
});

/** Atomic counters for abuse limits: INSERT .. ON CONFLICT DO UPDATE .. WHERE count < limit. */
export const quotaCounters = pgTable("quota_counters", {
  key: text("key").notNull(), // e.g. creator_email:2026-12-01, live_start:<ipHash>:2026-12-01T07
  count: integer("count").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [primaryKey({ columns: [t.key] })]);

/** Owner Gmail connection. Tokens are AES-GCM encrypted. Single row. */
export const gmailConnection = pgTable("gmail_connection", {
  id: text("id").primaryKey().default("owner"),
  email: text("email").notNull(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  scopes: text("scopes").notNull(),
  status: text("status", { enum: ["connected", "reauth_required"] }).notNull().default("connected"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const oauthStates = pgTable("oauth_states", {
  state: text("state").primaryKey(), expiresAt: ts("expires_at").notNull(),
});

export const events = pgTable("events", {
  id: id(), runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  invitationId: text("invitation_id"), type: text("type").notNull(), detail: jsonb("detail"), at: created(),
}, (t) => [index("events_run_idx").on(t.runId)]);

/** Watchdog: workflow processing heartbeat. */
export const heartbeats = pgTable("heartbeats", {
  name: text("name").primaryKey(), at: ts("at").notNull().default(sql`now()`),
});

/** Simulation mailbox storage so isolated simulations persist across serverless invocations. Never used in live mode. */
export const simMail = pgTable("sim_mail", {
  id: id(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  threadId: text("thread_id").notNull(),
  direction: text("direction", { enum: ["sent", "inbox"] }).notNull(),
  messageId: text("message_id").notNull(),
  key: text("key"),
  toEmail: text("to_email"),
  fromEmail: text("from_email"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  at: ts("at").notNull(),
}, (t) => [index("sim_mail_thread_idx").on(t.runId, t.threadId)]);

/** Extra browsers/devices that joined an existing workspace. Only a hash of each device's secret is stored. */
export const visitorSessions = pgTable("visitor_sessions", {
  secretHash: text("secret_hash").primaryKey(),
  visitorId: text("visitor_id").notNull().references(() => visitors.id, { onDelete: "cascade" }),
  createdAt: created(),
}, (t) => [index("visitor_sessions_visitor_idx").on(t.visitorId)]);

/** One-time, short-lived links that let another device join a workspace without accounts. Stored hashed. */
export const workspaceLinks = pgTable("workspace_links", {
  tokenHash: text("token_hash").primaryKey(),
  visitorId: text("visitor_id").notNull().references(() => visitors.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  /** True when the link was created from an unlocked Owner view, so the joining device is unlocked too. */
  grantsOwner: boolean("grants_owner").notNull().default(false),
  createdAt: created(),
}, (t) => [index("workspace_links_visitor_idx").on(t.visitorId)]);

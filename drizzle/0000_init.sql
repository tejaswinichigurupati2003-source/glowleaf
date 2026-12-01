CREATE TABLE "events" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"invitation_id" text,
	"type" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "failures" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"invitation_id" text,
	"operation" text NOT NULL,
	"explanation" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"blocking" boolean DEFAULT true NOT NULL,
	"next_action" text NOT NULL,
	"correlation_id" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gmail_connection" (
	"id" text PRIMARY KEY DEFAULT 'owner' NOT NULL,
	"email" text NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"scopes" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "heartbeats" (
	"name" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"invite_id" text NOT NULL,
	"creator_id" text NOT NULL,
	"creator_name" text NOT NULL,
	"creator_email" text NOT NULL,
	"campaign" text NOT NULL,
	"product" text NOT NULL,
	"deliverables" text NOT NULL,
	"post_deadline" text NOT NULL,
	"manager_email" text NOT NULL,
	"standard_paise" bigint NOT NULL,
	"max_paise" bigint NOT NULL,
	"state" jsonb NOT NULL,
	"stage" text DEFAULT 'INITIAL_PENDING' NOT NULL,
	"outcome" text,
	"reminder_sent" boolean DEFAULT false NOT NULL,
	"has_replied" boolean DEFAULT false NOT NULL,
	"gmail_thread_id" text,
	"version" integer DEFAULT 0 NOT NULL,
	"next_action" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"invitation_id" text NOT NULL,
	"direction" text NOT NULL,
	"kind" text NOT NULL,
	"gmail_message_id" text,
	"rfc_message_id" text,
	"from_email" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"decision" jsonb
);
--> statement-breakpoint
CREATE TABLE "oauth_states" (
	"state" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"invitation_id" text,
	"purpose" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"gmail_message_id" text,
	"gmail_thread_id" text,
	"last_error" text,
	"not_before" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "quota_counters" (
	"key" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "quota_counters_key_pk" PRIMARY KEY("key")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"visitor_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"fallback_email" text NOT NULL,
	"products" jsonb NOT NULL,
	"workflow_run_id" text,
	"started_at" timestamp with time zone,
	"deadline_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"sim_clock" timestamp with time zone,
	"business_completed_at" timestamp with time zone,
	"reporting_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppressions" (
	"email" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visitors" (
	"id" text PRIMARY KEY NOT NULL,
	"secret_hash" text NOT NULL,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visitors_secret_hash_unique" UNIQUE("secret_hash")
);
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "failures" ADD CONSTRAINT "failures_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_invitation_id_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_invitation_id_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_visitor_id_visitors_id_fk" FOREIGN KEY ("visitor_id") REFERENCES "public"."visitors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_run_idx" ON "events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "failures_run_idx" ON "failures" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inv_run_invite_uq" ON "invitations" USING btree ("run_id","invite_id");--> statement-breakpoint
CREATE UNIQUE INDEX "msg_gmail_uq" ON "messages" USING btree ("invitation_id","gmail_message_id");--> statement-breakpoint
CREATE INDEX "msg_inv_idx" ON "messages" USING btree ("invitation_id");--> statement-breakpoint
CREATE INDEX "outbox_status_idx" ON "outbox" USING btree ("status");--> statement-breakpoint
CREATE INDEX "runs_visitor_idx" ON "runs" USING btree ("visitor_id");--> statement-breakpoint
CREATE INDEX "runs_status_idx" ON "runs" USING btree ("status");
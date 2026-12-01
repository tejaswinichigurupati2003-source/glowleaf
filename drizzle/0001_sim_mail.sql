CREATE TABLE "sim_mail" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"thread_id" text NOT NULL,
	"direction" text NOT NULL,
	"message_id" text NOT NULL,
	"key" text,
	"to_email" text,
	"from_email" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sim_mail" ADD CONSTRAINT "sim_mail_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sim_mail_thread_idx" ON "sim_mail" USING btree ("run_id","thread_id");
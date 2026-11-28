CREATE TABLE "prepared_commits" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"base_branch" text NOT NULL,
	"base_commit" text NOT NULL,
	"work_branch" text NOT NULL,
	"draft_version" integer NOT NULL,
	"message" text NOT NULL,
	"files" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prepared_commits" ADD CONSTRAINT "prepared_commits_session_id_project_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."project_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prepared_commits_session_created_idx" ON "prepared_commits" USING btree ("session_id","created_at");
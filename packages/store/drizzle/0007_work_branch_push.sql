ALTER TABLE "prepared_commits" ADD COLUMN "push_sha" text;--> statement-breakpoint
ALTER TABLE "prepared_commits" ADD COLUMN "push_parent" text;--> statement-breakpoint
ALTER TABLE "prepared_commits" ADD COLUMN "pushed_at" timestamp with time zone;
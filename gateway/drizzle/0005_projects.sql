CREATE TABLE IF NOT EXISTS "projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "owner_token_hash" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "color_index" integer DEFAULT 0 NOT NULL,
  "summary_cache" jsonb,
  "summary_generated_at" timestamp with time zone,
  "summary_stale" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "projects_owner_name_active_uidx"
  ON "projects" ("owner_token_hash", lower("name"))
  WHERE "archived_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "projects_owner_updated_idx"
  ON "projects" ("owner_token_hash", "updated_at" DESC);
--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "project_id" uuid REFERENCES "projects"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meetings_project_started_idx"
  ON "meetings" ("project_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meetings_owner_started_idx"
  ON "meetings" ("owner_token_hash", "started_at" DESC);
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'transcript' NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_meeting_kind_idx"
  ON "chunks" ("meeting_id", "kind");

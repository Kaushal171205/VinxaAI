ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "access_code" text;
--> statement-breakpoint
UPDATE "projects"
SET "access_code" = 'WRP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
WHERE "access_code" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "projects_access_code_uidx"
  ON "projects" (upper("access_code"))
  WHERE "access_code" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "project_members" (
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "member_token_hash" text NOT NULL,
  "role" text DEFAULT 'member' NOT NULL,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "project_members_pk" PRIMARY KEY ("project_id", "member_token_hash")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_members_hash_idx"
  ON "project_members" ("member_token_hash");

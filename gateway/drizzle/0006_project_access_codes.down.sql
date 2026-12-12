DROP INDEX IF EXISTS "project_members_hash_idx";
--> statement-breakpoint
DROP TABLE IF EXISTS "project_members";
--> statement-breakpoint
DROP INDEX IF EXISTS "projects_access_code_uidx";
--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN IF EXISTS "access_code";

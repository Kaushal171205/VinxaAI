DROP INDEX IF EXISTS "chunks_meeting_kind_idx";
--> statement-breakpoint
ALTER TABLE "chunks" DROP COLUMN IF EXISTS "kind";
--> statement-breakpoint
DROP INDEX IF EXISTS "meetings_owner_started_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "meetings_project_started_idx";
--> statement-breakpoint
ALTER TABLE "meetings" DROP COLUMN IF EXISTS "project_id";
--> statement-breakpoint
DROP INDEX IF EXISTS "projects_owner_updated_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "projects_owner_name_active_uidx";
--> statement-breakpoint
DROP TABLE IF EXISTS "projects";

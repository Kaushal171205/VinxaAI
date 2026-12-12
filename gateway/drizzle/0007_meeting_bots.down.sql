DROP INDEX IF EXISTS "bot_sessions_owner_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "bot_sessions_meeting_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "bot_sessions_active_owner_url_uidx";
--> statement-breakpoint
DROP TABLE IF EXISTS "bot_sessions";
--> statement-breakpoint
ALTER TABLE "meetings" DROP COLUMN IF EXISTS "meet_url";
--> statement-breakpoint
ALTER TABLE "meetings" DROP COLUMN IF EXISTS "source";

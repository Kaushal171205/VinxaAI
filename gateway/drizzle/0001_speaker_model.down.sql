ALTER TABLE "segments" DROP COLUMN IF EXISTS "segment_speaker_override";
--> statement-breakpoint
ALTER TABLE "segments" DROP COLUMN IF EXISTS "speaker_id";
--> statement-breakpoint
DROP TABLE IF EXISTS "speaker_edits";
--> statement-breakpoint
DROP TABLE IF EXISTS "speakers";

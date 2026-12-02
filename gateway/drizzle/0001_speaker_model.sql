CREATE TABLE IF NOT EXISTS "speakers" (
	"meeting_id" uuid NOT NULL,
	"id" text NOT NULL,
	"first_seen_ms" integer NOT NULL,
	"color_index" integer DEFAULT 0 NOT NULL,
	"display_name" text,
	"alias_of" text,
	CONSTRAINT "speakers_meeting_id_id_pk" PRIMARY KEY("meeting_id","id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "speaker_edits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"undone_by" uuid
);
--> statement-breakpoint
ALTER TABLE "segments" ADD COLUMN IF NOT EXISTS "speaker_id" text;--> statement-breakpoint
ALTER TABLE "segments" ADD COLUMN IF NOT EXISTS "segment_speaker_override" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "speakers" ADD CONSTRAINT "speakers_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "speaker_edits" ADD CONSTRAINT "speaker_edits_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

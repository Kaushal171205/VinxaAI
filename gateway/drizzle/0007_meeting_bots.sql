ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'browser' NOT NULL;
--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "meet_url" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bot_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
  "owner_token_hash" text NOT NULL,
  "meet_url" text NOT NULL,
  "bot_name" text DEFAULT 'Vinxa AI Notetaker' NOT NULL,
  "status" text DEFAULT 'joining' NOT NULL,
  "profile_key" text,
  "error_code" text,
  "error_message" text,
  "participants_meta" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "joined_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bot_sessions_active_owner_url_uidx"
  ON "bot_sessions" ("owner_token_hash", "meet_url")
  WHERE "status" IN ('joining', 'waiting_admission', 'joined', 'reconnecting');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_sessions_meeting_idx"
  ON "bot_sessions" ("meeting_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_sessions_owner_idx"
  ON "bot_sessions" ("owner_token_hash", "created_at" DESC);

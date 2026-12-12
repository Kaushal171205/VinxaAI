ALTER TABLE "bot_sessions" ADD COLUMN IF NOT EXISTS "audio_confirmed" boolean DEFAULT false NOT NULL;

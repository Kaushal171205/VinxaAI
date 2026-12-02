ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "roster" jsonb DEFAULT '[]'::jsonb NOT NULL;

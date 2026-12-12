ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "allow_public_ask" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "speakers" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_embedding_hnsw_idx" ON "chunks" USING hnsw ("embedding" vector_cosine_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_text_fts_idx" ON "chunks" USING gin (to_tsvector('english', "text"));

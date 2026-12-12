DROP INDEX IF EXISTS "chunks_text_fts_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "chunks_embedding_hnsw_idx";
--> statement-breakpoint
ALTER TABLE "chunks" DROP COLUMN IF EXISTS "speakers";
--> statement-breakpoint
ALTER TABLE "meetings" DROP COLUMN IF EXISTS "allow_public_ask";

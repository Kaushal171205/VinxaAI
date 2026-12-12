import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load from gateway/.env, root .env, or current working directory
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const ConfigSchema = z.object({
  DATABASE_URL: z.string().default('postgresql://postgres:postgres@localhost:5432/wrapup'),
  STT_PROVIDER: z.enum(['deepgram', 'azure', 'mock']).default('deepgram'),
  DEEPGRAM_API_KEY: z.string().optional().default(''),
  LLM_PROVIDER: z.enum(['openai', 'anthropic', 'gemini', 'groq', 'mock']).default('openai'),
  LLM_API_KEY: z.string().optional().default(''),
  GATEWAY_PORT: z.coerce.number().default(Number(process.env.PORT || 8080)),
  NEXT_PUBLIC_GATEWAY_WS_URL: z.string().default('ws://localhost:8080/ws'),
  JWT_SECRET: z.string().default('wrapup_super_secret_jwt_signing_key_32chars_min'),
  ECHO_OVERLAP_THRESHOLD: z.coerce.number().default(0.7),
  ECHO_WINDOW_MS: z.coerce.number().default(1500),
  SHARED_MIC_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMOOTH_MAX_DURATION_MS: z.coerce.number().default(1000),
  SMOOTH_MAX_WORDS: z.coerce.number().default(3),
  SMOOTH_NEIGHBOR_GAP_MS: z.coerce.number().default(2000),
  SPLIT_SCORE_THRESHOLD: z.coerce.number().default(0.5),
  SPLIT_BORDERLINE_MIN: z.coerce.number().default(0.38),
  SPLIT_BORDERLINE_MAX: z.coerce.number().default(0.65),
  SPLIT_CONFIDENCE_THRESHOLD: z.coerce.number().default(0.72),
  SPLIT_WEIGHT_GAP: z.coerce.number().default(0.25),
  SPLIT_WEIGHT_CONTINUATION: z.coerce.number().default(0.25),
  SPLIT_WEIGHT_QUALITY: z.coerce.number().default(0.15),
  SPLIT_WEIGHT_ROSTER: z.coerce.number().default(0.15),
  SPLIT_WEIGHT_RECENCY: z.coerce.number().default(0.1),
  SPLIT_WEIGHT_AFTER_GAP: z.coerce.number().default(0.25),
  REDIARIZE_DIR: z.string().default('/tmp/wrapup-rediarize'),
  REDIARIZE_MAX_BYTES: z.coerce.number().default(50 * 1024 * 1024),
  REDIARIZE_TTL_HOURS: z.coerce.number().default(2),
  REDIARIZE_MIN_OVERLAP_CONFIDENCE: z.coerce.number().default(0.7),
  SPEAKER_FILLER_TOKENS: z
    .string()
    .default('yeah,yes,yep,ok,okay,uh,um,hmm,mm,mhm,right,sure,cool,ah,oh')
    .transform((v) =>
      v
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
    ),
  HINGLISH_ROMANIZE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  VECTOR_EXACT_THRESHOLD: z.coerce.number().int().min(0).default(5000),
  BOT_SERVICE_URL: z.string().default('http://localhost:8090'),
  BOT_SERVICE_SECRET: z.string().default('wrapup_bot_internal_secret_change_me'),
  BOT_MAX_PER_OWNER: z.coerce.number().int().min(1).default(2),
  CORS_ORIGIN: z.string().optional().default(''),
  APP_URL: z.string().optional().default('')
});

export const config = ConfigSchema.parse(process.env);

if (process.env.NODE_ENV === 'production') {
  if (
    !config.JWT_SECRET ||
    config.JWT_SECRET === 'wrapup_super_secret_jwt_signing_key_32chars_min' ||
    config.JWT_SECRET.length < 32
  ) {
    throw new Error('FATAL: JWT_SECRET must be set to a unique >=32-char secret in production.');
  }
  if (
    !config.BOT_SERVICE_SECRET ||
    config.BOT_SERVICE_SECRET === 'wrapup_bot_internal_secret_change_me'
  ) {
    throw new Error('FATAL: BOT_SERVICE_SECRET must be set to a unique secret in production.');
  }
}

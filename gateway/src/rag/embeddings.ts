import { config } from '../config.js';

export const EMBEDDING_DIMENSIONS = 1536;

/**
 * Deterministic, zero-dependency 1536-dim L2-normalized hashed unigram+bigram embedding.
 * Used in mock/offline mode or as a resilient fallback if the embedding API is unavailable.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIMENSIONS);
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const features: string[] = [...tokens];
  for (let i = 0; i + 1 < tokens.length; i++) {
    features.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const feat of features) {
    let h1 = 2166136261;
    let h2 = 0x811c9dc5;
    for (let i = 0; i < feat.length; i++) {
      const c = feat.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 16777619);
      h2 ^= c + i;
      h2 = Math.imul(h2, 16777619);
    }
    const idx = Math.abs(h1) % EMBEDDING_DIMENSIONS;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }

  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm) || 1;

  const out: number[] = new Array(EMBEDDING_DIMENSIONS);
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

async function embedWithOpenAI(texts: string[], apiKey: string): Promise<number[][]> {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      model: 'text-embedding-3-small',
      input: texts,
      dimensions: EMBEDDING_DIMENSIONS
    })
  });
  if (!res.ok) throw new Error(`OpenAI embedding error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { data?: Array<{ embedding: number[] }> };
  if (!data.data || data.data.length !== texts.length) {
    throw new Error('Unexpected OpenAI embedding response length');
  }
  return data.data.map((d) => d.embedding);
}

async function embedWithGemini(texts: string[], apiKey: string): Promise<number[][]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(2500),
    body: JSON.stringify({
      requests: texts.map((t) => ({
        model: 'models/gemini-embedding-001',
        content: { parts: [{ text: t }] },
        outputDimensionality: EMBEDDING_DIMENSIONS
      }))
    })
  });
  if (!res.ok) throw new Error(`Gemini embedding error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { embeddings?: Array<{ values: number[] }> };
  if (!data.embeddings || data.embeddings.length !== texts.length) {
    throw new Error('Unexpected Gemini embedding response length');
  }
  return data.embeddings.map((e) => e.values);
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const apiKey = config.LLM_API_KEY;
  if (!apiKey || config.LLM_PROVIDER === 'mock') {
    return texts.map((t) => computeLocalEmbedding(t));
  }

  try {
    if (config.LLM_PROVIDER === 'openai') {
      return await embedWithOpenAI(texts, apiKey);
    }
    if (config.LLM_PROVIDER === 'gemini') {
      return await embedWithGemini(texts, apiKey);
    }
  } catch (err) {
    console.warn('[Embeddings] Remote embedding failed, using local fallback:', (err as Error).message);
  }

  return texts.map((t) => computeLocalEmbedding(t));
}

export async function embedText(text: string): Promise<number[]> {
  const [vec] = await embedBatch([text]);
  return vec;
}

/**
 * lib/embedding.js — Semantic matching engine: embeddings, similarity, relevance.
 *
 * ROLE:    Core intelligence layer. Converts text to vectors and scores how
 *          semantically close an article title is to the user's search query.
 * OWNS:    Three in-memory Maps (all lost on server restart):
 *            rssCache          — RSS fetch results, TTL-bounded
 *            articleVectorCache — per-title embedding vectors
 *            embedCache        — raw embedding results keyed by text prefix
 * TALKS TO: Ollama LOCAL only (never the cloud AI client in lib/ai.js)
 * DO NOT:  Import from routes/* — this layer has no HTTP knowledge.
 *
 * GOTCHA:  All three caches are module-level singletons. They are shared
 *          across all route handlers in the same process. Clearing one
 *          (e.g. embedCache.clear() in search.js) affects all callers.
 */

import { Ollama } from "ollama";
import { EMBED_MODEL, EMBED_BASE_URL, EMBED_MODEL_STRICT } from "../config.js";

/**
 * Ollama client pointed at the LOCAL instance.
 * WHY: Embeddings must run locally for latency and privacy reasons.
 *      Never swap this for the cloud client in lib/ai.js.
 */
export const ollamaLocal = new Ollama({ host: EMBED_BASE_URL });

// ── In-memory caches ──────────────────────────────────────────────────────────

/**
 * RSS feed cache — stores fetched articles per feed URL.
 * Shape: Map<feedUrl: string, { articles: object[], fetchedAt: number }>
 * Managed by lib/rss.js (reads TTL from config.RSS_CACHE_TTL).
 * Exported here because rss.js imports it to avoid a circular dep.
 */
export const rssCache = new Map();

/**
 * Article vector cache — stores Float32Array embeddings per article title.
 * Shape: Map<title: string, Float32Array>
 * WHY: Avoids re-embedding the same title on every search. Titles are stable
 *      identifiers for articles so this key is safe and collision-resistant.
 */
export const articleVectorCache = new Map();

/**
 * Embed call cache — deduplicates raw Ollama embed API calls.
 * Shape: Map<"Q:"+text | "A:"+text, Float32Array>
 * Keys are prefixed with "Q:" (query) or "A:" (article) to prevent
 * cross-contamination when the same string appears as both.
 * WHY: Embedding the same query string multiple times per search is wasteful.
 */
export const embedCache = new Map();

// ── Cache utilities ───────────────────────────────────────────────────────────

/**
 * Returns the age in milliseconds of the oldest entry in rssCache.
 *
 * WHY:    Used by GET /api/cache-status to report how stale the RSS data is.
 * RETURNS: Age in ms, or null if rssCache is empty.
 */
export function getRssCacheAge() {
  if (!rssCache.size) return null;
  const oldest = Math.min(...[...rssCache.values()].map(v => v.fetchedAt));
  return Date.now() - oldest;
}

// ── Core math ─────────────────────────────────────────────────────────────────

/**
 * Computes the cosine similarity between two embedding vectors.
 *
 * WHY:    Cosine similarity measures the angle between vectors, not magnitude,
 *         making it robust to different text lengths. Range: -1.0 to 1.0,
 *         where 1.0 = identical direction, 0 = unrelated.
 * GOTCHA: Accepts both plain arrays and Float32Array — normalises internally.
 *         Returns 0 (not an error) if either vector has zero magnitude.
 *         A cosine score is only meaningful relative to the model that
 *         produced it — different embedding models have different baseline
 *         similarity levels even for completely unrelated text ("anisotropy").
 *         See the EMBED_MODEL_STRICT enforcement below for why this matters.
 *
 * @param {number[]|Float32Array} a
 * @param {number[]|Float32Array} b
 * @returns {number} Similarity score between -1.0 and 1.0
 */
export function cosineSimilarity(a, b) {
  const fa = (a instanceof Float32Array) ? a : new Float32Array(a);
  const fb = (b instanceof Float32Array) ? b : new Float32Array(b);
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < fa.length; i++) {
    dot  += fa[i] * fb[i];
    magA += fa[i] * fa[i];
    magB += fb[i] * fb[i];
  }
  return (magA && magB) ? dot / (Math.sqrt(magA) * Math.sqrt(magB)) : 0;
}

// ── EMBED_MODEL enforcement ───────────────────────────────────────────────────

/** True for any size/tag within the qwen3-embedding family (0.6b, 4b, 8b, ...). */
const isQwen3Family = EMBED_MODEL.toLowerCase().includes("qwen3-embedding");

/**
 * Refuses to start the server with an EMBED_MODEL outside the qwen3-embedding
 * family, unless EMBED_MODEL_STRICT=false is explicitly set in .env.
 *
 * WHY:    Confirmed directly against this app's own search.embedThreshold: the
 *         identical query/article pair (a clearly irrelevant article against
 *         an unrelated query) scored 17% on qwen3-embedding:8b, 50% on
 *         nomic-embed-text, and 63% on embeddinggemma-2:570m. Every one of
 *         those embeddings is "correct" by its own model's standards — this
 *         is a well-documented property of embedding models called
 *         anisotropy, where different training produces a different baseline
 *         cosine similarity even for totally unrelated text. The app's
 *         search.embedThreshold and its 40%-90% UI slider were calibrated
 *         against qwen3-embedding's distribution specifically. A different
 *         model family doesn't error or warn on its own — it just silently
 *         returns wrong relevance judgements, which is worse than refusing
 *         to start.
 * GOTCHA: This check runs once at module load (this module is imported by
 *         routes/search.js and routes/collection.js, both loaded before the
 *         server starts listening in server.js), so a misconfigured
 *         EMBED_MODEL is caught immediately on startup, not on the first
 *         search request.
 */
if (!isQwen3Family && EMBED_MODEL_STRICT) {
  console.error(
    `\n❌ EMBED_MODEL="${EMBED_MODEL}" is not a qwen3-embedding model — refusing to start.\n\n` +
    `This app's relevance threshold (search.embedThreshold, and its 40%-90% UI\n` +
    `slider) was calibrated against qwen3-embedding's cosine-similarity range.\n` +
    `Other embedding models have a different baseline similarity even for\n` +
    `completely unrelated text (a documented property called anisotropy) — for\n` +
    `example, the exact same irrelevant query/article pair scored 17% on\n` +
    `qwen3-embedding:8b, 50% on nomic-embed-text, and 63% on\n` +
    `embeddinggemma-2:570m. Swapping models without re-tuning the threshold\n` +
    `silently breaks search relevance.\n\n` +
    `Supported: any qwen3-embedding:* size — e.g. qwen3-embedding:0.6b,\n` +
    `qwen3-embedding:4b, qwen3-embedding:8b.\n\n` +
    `If you understand the tradeoff and want to use a different model anyway,\n` +
    `set EMBED_MODEL_STRICT=false in your .env. You will then need to re-tune\n` +
    `search.embedThreshold yourself — probe the new model's real score range\n` +
    `first with a few calls to GET /api/debug-embed.\n`
  );
  process.exit(1);
}

if (!isQwen3Family && !EMBED_MODEL_STRICT) {
  console.warn(
    `⚠️  EMBED_MODEL_STRICT=false — running EMBED_MODEL="${EMBED_MODEL}" outside ` +
    `the qwen3-embedding family. search.embedThreshold was NOT calibrated for ` +
    `this model; verify its real score range with GET /api/debug-embed before ` +
    `trusting search results.`
  );
}

// ── Model-specific task prefixes ─────────────────────────────────────────────

/**
 * Per-family task-prefix definitions for embedding models that need them.
 *
 * WHY:    Many embedding models are trained "asymmetrically" — a query and
 *         the documents it's compared against must be wrapped in different
 *         instruction text, or retrieval quality drops. This table only
 *         matters when EMBED_MODEL_STRICT=false is set (see enforcement
 *         above) — by default this app only runs qwen3-embedding, whose
 *         entry is always applied regardless of the strict flag.
 * HOW TO ADD A NEW MODEL: add one entry below — no other code in this file
 *         needs to change. Key is matched as a case-insensitive substring of
 *         EMBED_MODEL (so "qwen3-embedding:8b", "qwen3-embedding:0.6b", and
 *         "nomic-embed-text:v1.5" all match their base family name without
 *         needing the exact Ollama tag). query()/document() return the exact
 *         string sent to Ollama.
 * GOTCHA: Omitting a model here is a deliberate, valid choice — some models
 *         (bge-m3, all-minilm, gte-*, snowflake-arctic-embed*) are trained to
 *         perform well with no prefix at all, and adding one would only hurt.
 *         Only add an entry when the model's own card documents one.
 *
 * Sources (checked against each model's own documentation):
 *   qwen3-embedding   — Qwen model card, instruction-style prefix
 *   embeddinggemma(-2)— Google's EmbeddingGemma prompt instructions
 *   nomic-embed-text  — Nomic's model card (search_query: / search_document:)
 *   mxbai-embed-large — mixedbread.ai model card (query-only prefix)
 *   bge-large         — BAAI model card (query-only prefix, same as mxbai)
 *   multilingual-e5   — intfloat's model card (query: / passage:)
 */
const EMBED_PREFIXES = {
  "qwen3-embedding": {
    query:    text => `Instruct: Retrieve relevant news articles\nQuery: ${text}`,
    document: text => `Instruct: Represent this news article title for retrieval\nQuery: ${text}`,
  },
  "embeddinggemma": {
    query:    text => `task: search result | query: ${text}`,
    document: text => `title: none | text: ${text}`,
  },
  "nomic-embed-text": {
    query:    text => `search_query: ${text}`,
    document: text => `search_document: ${text}`,
  },
  "mxbai-embed-large": {
    query:    text => `Represent this sentence for searching relevant passages: ${text}`,
    document: text => text, // no document-side prefix for this model
  },
  "bge-large": {
    query:    text => `Represent this sentence for searching relevant passages: ${text}`,
    document: text => text, // no document-side prefix for this model
  },
  "multilingual-e5": {
    query:    text => `query: ${text}`,
    document: text => `passage: ${text}`,
  },
  // bge-m3, all-minilm, gte-*, snowflake-arctic-embed* etc. are intentionally
  // absent — they're trained to work well prefix-free (see GOTCHA above).
};

/**
 * Resolves which EMBED_PREFIXES entry (if any) applies to the currently
 * configured EMBED_MODEL.
 *
 * GOTCHA: EMBED_MODEL is a static value loaded once from .env at process
 *         start (see config.js) — it cannot change without a server restart,
 *         so resolving this once at module load (rather than on every
 *         getEmbedding() call) is safe and cheap.
 *
 * @returns {{ query: (text: string) => string, document: (text: string) => string } | null}
 */
function resolveEmbedPrefixFamily() {
  const lower = EMBED_MODEL.toLowerCase();
  const match = Object.entries(EMBED_PREFIXES).find(([key]) => lower.includes(key));
  return match ? match[1] : null;
}

/** Resolved once at module load — see resolveEmbedPrefixFamily() GOTCHA. */
const activePrefixFamily = resolveEmbedPrefixFamily();

// ── Embedding ─────────────────────────────────────────────────────────────────

/**
 * Converts a text string into a Float32Array embedding vector via local Ollama.
 *
 * WHY:    Abstracts the Ollama API version differences (embed vs embeddings)
 *         and applies the task-specific instruction prefix the active
 *         EMBED_MODEL needs, if any (see EMBED_PREFIXES above).
 * GOTCHA: Returns null (does NOT throw) on any failure — Ollama offline,
 *         model not pulled, empty response. Callers must handle null.
 *         embedCache is keyed on the first 200 chars of text — extremely long
 *         strings with identical prefixes will share a cache entry.
 *
 * @param {string}  text    - The text to embed (article title or search query)
 * @param {boolean} isQuery - True for search queries, false for article titles.
 *                            Selects which side of EMBED_PREFIXES applies (if
 *                            the active model has an entry) and the
 *                            embedCache key prefix ("Q:" vs "A:").
 * @returns {Promise<Float32Array|null>}
 */
export async function getEmbedding(text, isQuery = false) {
  const key = (isQuery ? "Q:" : "A:") + text.slice(0, 200);
  if (embedCache.has(key)) return embedCache.get(key);

  try {
    // Apply the active model's task prefix, if it has one registered —
    // see EMBED_PREFIXES / resolveEmbedPrefixFamily() above.
    const input = activePrefixFamily
      ? (isQuery ? activePrefixFamily.query(text) : activePrefixFamily.document(text))
      : text;

    // Try new API first (ollama.embed), fall back to older API (ollama.embeddings)
    let vec = null;
    try {
      const res = await ollamaLocal.embed({ model: EMBED_MODEL, input });
      vec = res.embeddings?.[0] || res.embedding;
    } catch {
      const res = await ollamaLocal.embeddings({ model: EMBED_MODEL, prompt: input });
      vec = res.embedding;
    }

    if (!vec || !vec.length) {
      console.warn("  Empty embedding returned for:", text.slice(0, 50));
      return null;
    }

    const typedVec = new Float32Array(vec);
    embedCache.set(key, typedVec);
    return typedVec;
  } catch (err) {
    console.warn("  Embedding error:", err.message);
    return null; // caller must treat null as "embedding unavailable"
  }
}

// ── Relevance scoring ─────────────────────────────────────────────────────────

/**
 * Determines whether a single article is semantically relevant to a query.
 *
 * WHY:    Wraps getEmbedding + cosineSimilarity with caching and structured
 *         return value so routes/search.js doesn't manage vector logic inline.
 * GOTCHA: If getEmbedding returns null (Ollama offline), this returns
 *         { relevant: false, score: 0 } silently — the search continues in
 *         degraded mode without surfacing an error to the user per article.
 *         The route-level fallback to keyword mode handles the offline case.
 *         Only articles scoring >= 30% are logged to avoid console noise.
 *
 * @param {object}      article   - Article object with at least a `title` string
 * @param {Float32Array} queryVec - Pre-computed query embedding from getEmbedding()
 * @param {number}       threshold - Minimum score to consider relevant (0.0–1.0)
 * @returns {Promise<{ relevant: boolean, score: number, topic: string }>}
 */
export async function isRelevant(article, queryVec, threshold) {
  try {
    // Check articleVectorCache before calling Ollama
    let articleVec = articleVectorCache.get(article.title);
    if (!articleVec) {
      articleVec = await getEmbedding(article.title);
      if (articleVec) articleVectorCache.set(article.title, new Float32Array(articleVec));
    }

    // If embedding failed, mark as not relevant rather than throwing
    if (!articleVec) return { relevant: false, topic: "", score: 0 };

    const score    = cosineSimilarity(queryVec, articleVec);
    const relevant = score >= threshold;
    const pct      = Math.round(score * 100);

    // Log articles scoring 30%+ to help debug threshold tuning
    if (pct >= 30) {
      console.log(`  ${relevant ? "✅" : "  "} ${pct}% | ${article.title.slice(0, 70)}`);
    }

    return {
      relevant,
      score: Math.round(score * 100) / 100,
      // topic is only populated on relevant matches — used as a label in history
      topic: relevant ? article.title.slice(0, 80) : "",
    };
  } catch (err) {
    console.warn("  Match error:", err.message);
    return { relevant: false, topic: "", score: 0 };
  }
}

import 'dotenv/config';

/**
 * config.js — Single source of truth for all environment variables and constants.
 *
 * ROLE:    Centralises every tuneable value so no magic strings or numbers
 *          appear elsewhere in the codebase.
 * RULE:    No other file should call process.env directly — import from here.
 * GOTCHA:  __dirname is re-derived here because ES Modules do not expose it
 *          natively. All DB and JSON file paths are built relative to this.
 */

import { fileURLToPath } from "url";
import { dirname, join } from "path";

/** Absolute path to the project root — used to build all file paths below. */
export const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Server ────────────────────────────────────────────────────────────────────

/** TCP port Express listens on. Override with PORT env var. */
export const PORT = process.env.PORT || 3000;

// ── Cloud AI model (Ollama Cloud) ─────────────────────────────────────────────
// Used for: summaries, keyword extraction, tag suggestions.
// These calls go OUT to Ollama's cloud API and require an API key.
// GOTCHA: Only read/used when AI_ENGINE="local" (see below). When AI_ENGINE is
//         "remote_ai_processor", these three are ignored by lib/ai.js entirely —
//         the remote processor has its own model selection (AI_PROCESSOR_MODE)
//         and its own auth (REMOTE_PROCESSOR_API_KEY).

/** Ollama cloud model name — e.g. "qwen3.5:cloud", "llama3:cloud". */
export const AI_MODEL = process.env.AI_MODEL || "qwen3.5:cloud";

/**
 * Ollama Cloud API key.
 * GOTCHA: If empty or missing, any route that calls callAI() returns HTTP 500
 *         immediately. Routes check this before making AI calls.
 */
export const AI_API_KEY = process.env.AI_API_KEY || "";

/** Base URL for the cloud Ollama API endpoint. */
export const AI_BASE_URL = process.env.AI_BASE_URL || "https://ollama.com";

// ── AI engine selector ────────────────────────────────────────────────────────
// Chooses which backend lib/ai.js's callAI() talks to for summaries, keyword
// extraction, and tag suggestions. Does NOT affect embedding — embeddings
// (lib/embedding.js) always stay on local Ollama regardless of this setting,
// so semantic search keeps working standalone on a Raspberry Pi even when
// AI_ENGINE is set to "remote_ai_processor".
//
//   "local"               — (default) existing behaviour, unchanged. Uses
//                            AI_MODEL / AI_API_KEY / AI_BASE_URL above via
//                            the Ollama client (local Ollama or Ollama Cloud,
//                            same as before this feature existed).
//   "remote_ai_processor" — routes callAI() to a self-hosted Remote AI
//                            Processor hub instead (see REMOTE_PROCESSOR_*
//                            below), which has the RAM/VRAM to run larger
//                            models (14B/30B+) than the Pi itself.
export const AI_ENGINE = process.env.AI_ENGINE || "local";

// ── Remote AI Processor (only used when AI_ENGINE="remote_ai_processor") ─────
// A self-hosted AI gateway (see the separate remote-ai-processor project) that
// queues requests and routes them to larger local/cloud models by "mode".
// newsLookup only ever uses its "thinking"/"thinking-small" modes here — never
// "embed" (local embedding is untouched) and never "vision" (not used by
// newsLookup today).

/** Base URL of the Remote AI Processor, e.g. "https://192.168.50.17:3000". */
export const REMOTE_PROCESSOR_URL = process.env.REMOTE_PROCESSOR_URL || "";

/**
 * Processor job mode to request for summaries/keywords/tags.
 * GOTCHA: Must be one of the processor's text modes — "thinking" or
 *         "thinking-small". Any other value is passed through as-is and will
 *         be rejected by the processor at request time (fail fast, not here).
 * Default: "thinking-small" — matches the processor's smaller/faster
 *          reasoning model, per the explicit "if missing, default to
 *          thinking-small" instruction this was built against.
 */
export const AI_PROCESSOR_MODE = process.env.AI_PROCESSOR_MODE || "thinking-small";

/**
 * Bearer-style key for the Remote AI Processor's own `x-api-key` header.
 * GOTCHA: Independent of AI_API_KEY (which is for Ollama Cloud, not this hub).
 *         Leave blank if the processor's own API_KEY env var is unset.
 */
export const REMOTE_PROCESSOR_API_KEY = process.env.REMOTE_PROCESSOR_API_KEY || "";

/**
 * Identifies this app as a client in the processor's job log / dashboard
 * analytics (X-Client-Id header), so its usage is distinguishable from other
 * devices calling the same hub.
 */
export const REMOTE_PROCESSOR_CLIENT_ID = process.env.REMOTE_PROCESSOR_CLIENT_ID || "newslookup";

/**
 * Context window size (tokens) requested from the remote model via the
 * Ollama-compatible `num_ctx` option.
 * Default: 16384 — matches the num_ctx already used for deepseek-r1:14b in
 *          model-profiles.json, i.e. not an arbitrary choice for this codebase.
 */
export const AI_CONTEXT_WINDOW = parseInt(process.env.AI_CONTEXT_WINDOW || "16384");

// ── Local embedding model (Ollama Local) ──────────────────────────────────────
// Used for: semantic article matching in POST /api/search.
// These calls stay LOCAL — Ollama must be running on the same machine.
// Pull the model first:
//   ollama pull qwen3-embedding:0.6b   (tiny, ~400MB, fast)
//   ollama pull qwen3-embedding:8b     (best quality, needs ~5GB RAM)

/** Ollama local model name for generating text embeddings. */
export const EMBED_MODEL = process.env.EMBED_MODEL || "qwen3-embedding:8b";

/** Base URL for the local Ollama instance — must never point to a cloud URL. */
export const EMBED_BASE_URL = process.env.EMBED_BASE_URL || "http://localhost:11434";

/**
 * Whether EMBED_MODEL is restricted to the qwen3-embedding family.
 *
 * WHY:    Embedding models are NOT interchangeable by absolute cosine-similarity
 *         score — different models have wildly different baseline similarity
 *         ("anisotropy"), even for completely unrelated text. We measured this
 *         directly: the same query/article pair scored 17% on qwen3-embedding:8b,
 *         50% on nomic-embed-text, and 63% on embeddinggemma-2:570m — all for an
 *         article with ZERO topical relevance to the query. This app's
 *         search.embedThreshold (and its 40%-90% UI slider range) was tuned
 *         against qwen3-embedding's distribution specifically. Swapping in a
 *         different model family silently breaks relevance filtering with no
 *         error — results still come back, they're just wrong — which is worse
 *         than a hard failure.
 * DEFAULT: true. Any size within the qwen3-embedding family (0.6b, 4b, 8b, ...)
 *         is always allowed regardless of this flag, since they share the same
 *         training lineage and calibration.
 * OVERRIDE: Set EMBED_MODEL_STRICT=false in .env to lift the restriction and
 *         use any Ollama embedding model. lib/embedding.js still applies the
 *         correct task-prefix format for several known model families
 *         (nomic-embed-text, embeddinggemma, mxbai-embed-large, bge-large,
 *         multilingual-e5) when this is set, but YOU are responsible for
 *         re-tuning search.embedThreshold for that model's actual score range
 *         — probe it first with GET /api/debug-embed.
 */
export const EMBED_MODEL_STRICT = (process.env.EMBED_MODEL_STRICT ?? "true").toLowerCase() !== "false";

// ── RSS cache TTL ─────────────────────────────────────────────────────────────

/**
 * How long (ms) RSS feed data is kept in memory before a live refetch.
 * Default: 15 minutes (900,000ms).
 * GOTCHA: In-memory only — restarting the server clears all RSS cache.
 */
export const RSS_CACHE_TTL = parseInt(process.env.RSS_CACHE_TTL || "900000");

// ── File paths ────────────────────────────────────────────────────────────────

/** SQLite file for search history + keyword cache. Managed by db/articlesDb.js. */
export const DB_PATH = join(__dirname, "articles.db");

/** SQLite file for saved clippings + summary cache. Managed by db/collectionDb.js. */
export const COLLECTION_PATH = join(__dirname, "collection.db");

/**
 * JSON file listing all RSS news sources.
 * Shape per entry: { name: string, region: string, rss: string (URL) }
 * Updated at runtime via PUT /api/sites in routes/search.js.
 */
export const SITES_PATH = join(__dirname, "rss-sites.json");

/**
 * JSON file containing per-model Ollama generation options.
 * Shape: { "model-name": { temperature: 0.7, top_p: 0.9 }, _comment: "..." }
 * GOTCHA: Missing file or unknown model name is silently ignored —
 *         Ollama model defaults are used instead. Never throws.
 *         Only consulted when AI_ENGINE="local" — the remote processor path
 *         does not use per-model profiles from this file.
 */
export const PROFILES_PATH = join(__dirname, "model-profiles.json");

// ── Rate limiting ─────────────────────────────────────────────────────────────

/**
 * Rate-limit settings for outbound AI API calls.
 * Currently defined but not yet wired into callAI() — reserved for future use.
 *   delayMs:      minimum pause between consecutive calls
 *   maxRetries:   max retry attempts on transient failure
 *   retryDelayMs: wait before each retry
 */
export const RATE_LIMIT = {
  delayMs:      700,
  maxRetries:   3,
  retryDelayMs: 15000,
};

// ── Keyword cache TTL ─────────────────────────────────────────────────────────

/**
 * How long (ms) AI-generated keyword suggestions stay "fresh" in the DB cache.
 * After this, GET /api/suggested-keywords returns { status: "stale" }.
 * Client should call POST /api/suggested-keywords/generate to refresh.
 * Default: 3 hours.
 */
export const SUGGESTED_KEYWORDS_TTL_MS = 3 * 60 * 60 * 1000;

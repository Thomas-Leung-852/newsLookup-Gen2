/**
 * lib/ai.js — Cloud AI client, model profiles, callAI wrapper, HTML stripper.
 *
 * ROLE:    Provides a single callAI() function that all routes use for any
 *          AI feature: summaries, keyword extraction, tag suggestions.
 * OWNS:    `ollama` — the cloud Ollama client instance (AI_ENGINE="local")
 *          callRemoteAI() — the Remote AI Processor client (AI_ENGINE="remote_ai_processor")
 * TALKS TO: Ollama CLOUD API (AI_BASE_URL) or the Remote AI Processor
 *          (REMOTE_PROCESSOR_URL), local filesystem (model-profiles.json)
 * DO NOT:  Use ollamaLocal from lib/embedding.js here — embedding is always
 *          local regardless of AI_ENGINE, and is intentionally never touched
 *          by this file.
 *
 * GOTCHA:  callAI() strips <think>...</think> blocks from responses because
 *          some reasoning models (e.g. qwen3, gpt-oss, deepseek-r1) return
 *          their chain-of-thought wrapped in those tags before the actual
 *          answer. This stripping applies to both engines, in one place.
 *
 * ENGINE SELECTION: callAI() branches on config.AI_ENGINE:
 *   "local"               — unchanged pre-existing behaviour, via ollama.chat().
 *   "remote_ai_processor" — delegates to callRemoteAI(), which talks to a
 *                           self-hosted Remote AI Processor hub instead.
 *                           AI_MODEL / model-profiles.json are NOT consulted
 *                           in this branch — the processor picks its own
 *                           model per AI_PROCESSOR_MODE.
 */

import { Ollama }       from "ollama";
import { readFileSync } from "fs";
import https            from "https";
import fetch            from "node-fetch";
import {
  AI_MODEL, AI_API_KEY, AI_BASE_URL, PROFILES_PATH,
  AI_ENGINE, REMOTE_PROCESSOR_URL, REMOTE_PROCESSOR_API_KEY,
  REMOTE_PROCESSOR_CLIENT_ID, AI_PROCESSOR_MODE, AI_CONTEXT_WINDOW,
} from "../config.js";

/**
 * Ollama cloud client — authenticated via Bearer token when AI_API_KEY is set.
 * WHY: Ollama local instances need no auth header; cloud instances require one.
 *      The conditional prevents sending an empty Authorization header locally.
 * GOTCHA: Constructed unconditionally even when AI_ENGINE="remote_ai_processor" —
 *         cheap to construct, and keeps this module's shape simple. It's simply
 *         never called in that mode.
 */
const ollamaConfig = {
  host:    AI_BASE_URL,
  headers: AI_API_KEY && AI_API_KEY !== "ollama"
    ? { Authorization: "Bearer " + AI_API_KEY }
    : {},
};
export const ollama = new Ollama(ollamaConfig);

// Log auth mode / engine at startup to help debug misconfiguration
if (AI_ENGINE === "remote_ai_processor") {
  console.log(
    `🔧 AI engine: remote_ai_processor — url=${REMOTE_PROCESSOR_URL || "(unset!)"}, ` +
    `mode=${AI_PROCESSOR_MODE}, auth=${REMOTE_PROCESSOR_API_KEY ? "key set" : "no auth"}`
  );
} else {
  console.log(
    `🔧 Ollama AI client: host=${AI_BASE_URL}, auth=${
      AI_API_KEY && AI_API_KEY !== "ollama" ? "Bearer key set" : "no auth (local)"
    }`
  );
}

// ── Model profiles (AI_ENGINE="local" only) ───────────────────────────────────

/**
 * Loads all model generation profiles from model-profiles.json.
 *
 * WHY:    Different models need different Ollama options (temperature, top_p,
 *         repeat_penalty etc.) for best results. Externalising these into a
 *         JSON file means tuning doesn't require code changes.
 * GOTCHA: Returns an empty object {} if the file is missing, unreadable, or
 *         malformed — never throws. The _comment key is stripped before return.
 *         Only meaningful for AI_ENGINE="local" — the remote processor path
 *         does not call this.
 * RETURNS: { "model-name": { temperature, top_p, ... }, ... } or {}
 */
export function loadModelProfiles() {
  try {
    const raw = JSON.parse(readFileSync(PROFILES_PATH, "utf8"));
    const { _comment, ...profiles } = raw; // strip documentation key
    return profiles;
  } catch (err) {
    console.warn(`⚠️  Could not load model-profiles.json: ${err.message}`);
    return {};
  }
}

/**
 * Returns the Ollama options object for the currently configured AI_MODEL.
 *
 * WHY:    Centralises model-option lookup so callAI() stays clean.
 * GOTCHA: Returns {} (not null) if no profile exists for AI_MODEL.
 *         An empty object means "let Ollama use its own defaults" — this is
 *         intentional and safe. Logs a notice so developers know it's happening.
 * RETURNS: { temperature, top_p, ... } or {}
 */
export function getModelOptions() {
  const profiles = loadModelProfiles();
  const profile  = profiles[AI_MODEL];
  if (!profile || Object.keys(profile).length === 0) {
    console.log(`ℹ️  No model profile for "${AI_MODEL}" — using Ollama defaults`);
    return {};
  }
  return profile;
}

// ── Readiness check (used by routes that gate on "is AI configured?") ────────

/**
 * Reports whether callAI() is currently able to make a request, given the
 * active AI_ENGINE.
 *
 * WHY:    Some routes (keywords.js /generate, collection.js /suggest-tags)
 *         refuse to even try an AI call when nothing is configured, so they
 *         can return a clear error instead of an opaque failure deep inside
 *         callAI(). Previously they checked AI_API_KEY directly — which is
 *         only meaningful for AI_ENGINE="local" (Ollama Cloud). That check
 *         stayed true even when running against the remote processor, where
 *         AI_API_KEY is irrelevant and REMOTE_PROCESSOR_URL is what matters.
 * GOTCHA: This does not verify reachability — only that the required
 *         configuration value is present. A genuinely unreachable processor
 *         or invalid key still surfaces as a callAI() failure at request time.
 *
 * @returns {boolean}
 */
export function isAIReady() {
  if (AI_ENGINE === "remote_ai_processor") return !!REMOTE_PROCESSOR_URL;
  return !!AI_API_KEY;
}

// ── Remote AI Processor client (AI_ENGINE="remote_ai_processor" only) ────────

/**
 * TLS agent tolerant of the processor's self-signed certificate — same
 * trust model the processor's own client.js uses (rejectUnauthorized: false),
 * appropriate for a private LAN. Only constructed/used when the processor's
 * URL is actually https.
 */
const insecureAgent = new https.Agent({ rejectUnauthorized: false });

/**
 * Sends a single-turn prompt to the Remote AI Processor's non-streaming batch
 * endpoint and returns the raw response text.
 *
 * WHY:    Mirrors callAI()'s local-engine contract (single prompt string in,
 *         response string out) so callAI() can delegate here without any
 *         caller (routes/*.js) needing to know which engine served the request.
 *         Uses /api/v1/process/batch (not the SSE /api/v1/process) because
 *         newsLookup's routes are synchronous request/response, same reasoning
 *         the processor's own client.js documents for slow models.
 * GOTCHA: Does NOT catch errors — same contract as the local branch; callers
 *         (routes) already wrap callAI() in try/catch. Does NOT fall back to
 *         local Ollama on failure — a remote failure surfaces as a callAI()
 *         failure, by design.
 *
 * @param {string} prompt
 * @returns {Promise<string>} raw (unstripped) response text
 */
async function callRemoteAI(prompt) {
  if (!REMOTE_PROCESSOR_URL) {
    throw new Error("AI_ENGINE is remote_ai_processor but REMOTE_PROCESSOR_URL is not set.");
  }

  const url = `${REMOTE_PROCESSOR_URL.replace(/\/$/, "")}/api/v1/process/batch`;
  const headers = {
    "Content-Type": "application/json",
    "X-Client-Id":  REMOTE_PROCESSOR_CLIENT_ID,
    ...(REMOTE_PROCESSOR_API_KEY ? { "x-api-key": REMOTE_PROCESSOR_API_KEY } : {}),
  };
  const body = JSON.stringify({
    mode:         AI_PROCESSOR_MODE,
    userPrompt:   prompt,
    systemPrompt: "",
    options:      { num_ctx: AI_CONTEXT_WINDOW },
  });

  const res = await fetch(url, {
    method: "POST",
    headers,
    body,
    // Self-signed cert tolerance only matters for https:// targets — passing
    // the agent for an http:// URL is harmless (node-fetch ignores it).
    agent: url.startsWith("https:") ? insecureAgent : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Remote AI Processor error ${res.status}`);
  }
  return data.result ?? "";
}

// ── AI call wrapper ───────────────────────────────────────────────────────────

/**
 * Sends a single-turn prompt to the configured AI engine and returns the
 * cleaned response text.
 *
 * WHY:    Wraps either ollama.chat() or the Remote AI Processor so all routes
 *         share the same model/options handling and <think> tag stripping
 *         logic in one place, regardless of which engine is active.
 * GOTCHA: Does NOT catch errors — callers (routes) are responsible for
 *         try/catch so they can return appropriate HTTP error responses.
 *         Strips <think>...</think> blocks which reasoning models inject
 *         before their final answer. Without stripping, bullet-point summaries
 *         would include the model's raw reasoning chain.
 * RETURNS: Cleaned response string with think blocks and leading/trailing
 *          whitespace removed.
 *
 * @param {string} prompt - Full prompt string to send as a user message
 * @returns {Promise<string>}
 */
export async function callAI(prompt) {
  let rawContent;

  if (AI_ENGINE === "remote_ai_processor") {
    rawContent = await callRemoteAI(prompt);
  } else {
    const modelOptions = getModelOptions();
    const response = await ollama.chat({
      model:    AI_MODEL,
      messages: [{ role: "user", content: prompt }],
      stream:   false,
      // Only pass options if the profile is non-empty to avoid overriding defaults with {}
      ...(Object.keys(modelOptions).length > 0 && { options: modelOptions }),
    });
    rawContent = response.message.content;
  }

  return rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, "") // strip reasoning chain
    .trim();
}

// ── HTML utility ──────────────────────────────────────────────────────────────

/**
 * Strips HTML tags and collapses whitespace from a raw HTML string.
 *
 * WHY:    Article pages fetched in routes/summarise.js contain script/style
 *         blocks, navigation, and ads that waste AI context tokens. This
 *         reduces a 50KB page to its readable text content.
 * GOTCHA: This is a regex-based stripper, not a DOM parser. It handles
 *         the common case well but may leave artefacts from malformed HTML
 *         or unusual tag structures. Sufficient for news article text.
 * RETURNS: Plain text with single spaces between words, no leading/trailing whitespace.
 *
 * @param {string} html - Raw HTML string
 * @returns {string}
 */
export function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "") // remove script blocks entirely
    .replace(/<style[\s\S]*?<\/style>/gi, "")   // remove style blocks entirely
    .replace(/<[^>]+>/g, " ")                   // replace all remaining tags with space
    .replace(/\s+/g, " ")                       // collapse multiple spaces
    .trim();
}

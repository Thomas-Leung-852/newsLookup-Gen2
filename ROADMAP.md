# ROADMAP.md — newsLookup Gen2
> Tracks planned features and completed milestones.
> Update this file when a task is started, completed, or reprioritised.

---

## 🔖 Completed

| Version | Task |
|---|---|
| 1.0.0 | Initial release — RAG + embedding, Express UI, SQLite, My Clippings, RSS Editor |
| 1.1.0 | Import/export for My Clippings |
| 1.1.0 | Responsive UI |
| 1.1.0 | Re-embedding API for clippings without vectors |
| 1.2.0 | AI-suggested trending keywords from today's headlines |
| 1.2.0 | Tags for clippings — AI auto-suggest + manual edit |
| 1.2.0 | Fixed date range filtering in clippings search |
| 1.2.0 | Fixed missing tags field in clipping export |
| 1.2.0 | Refactored monolithic server into modular routes / lib / db structure |
| 1.2.0 | Created PROJECT_MAP.md for AI session bootstrapping |
| 1.3.0 | Setup script for Windows (`setup-windows.ps1`) |
| 1.3.0 | Setup script for Linux (`setup-linux.sh`) |
| 1.3.0 | Uninstall script for Windows (`uninstall-windows.ps1`) |
| 1.3.0 | Uninstall script for Linux (`uninstall-linux.sh`) |
| 1.3.0 | Fixed `dotenv` not loaded in `config.js` — `.env` silently ignored on Windows |
| 1.3.0 | Two-file settings merge — `app-settings.default.json` (Git) + `app-settings.json` (user) |
| 1.3.0 | README restructured with setup guide, uninstall section, accurate project structure |
| 1.3.0 | `.gitignore` updated to exclude user-specific runtime files |
| 1.3.0 | Replaced default local reasoning model from `gpt-oss:20b` to `qwen2.5:7b` in setup scripts |
| 1.3.0 | Configurable `keywords.maxTitlesForAI` setting — adjustable per model via Settings UI |
| 1.3.0 | Mobile UI: welcome card hidden on small screens |
| 1.3.0 | Mobile UI: keyword label hidden on small screens |
| 1.4.0 | Article thumbnails extracted from RSS feeds — multi-pattern support (media:thumbnail, media:content, enclosure, plain image URL, img-in-description) |
| 1.4.0 | Fixed XML parser config — `ignoreAttributes:false` added so feed attributes (url, type, medium) are correctly parsed across all sources |
| 1.4.0 | Thumbnails shown in search results table (desktop + mobile), all four preview modals (Today / Yesterday / Week / All Time), and My Clippings cards |
| 1.4.0 | Session-based thumbnail show/hide toggle button on main search page |
| 1.4.0 | Configurable thumbnail size (Small / Medium / Large / Extra Large) in Settings — new `ui` domain with `select` type; CSS variable drives size consistently across all pages |
| 1.4.0 | `select` control type added to settings schema system (`lib/settings.js` + `js/settings.js`) |
| 1.4.0 | `thumbnail` field persisted to `collection` DB table — auto-migration for existing databases |
| 1.4.0 | Both clip paths (`clipArticle()` + `addToCollection()`) pass thumbnail to the collection API |
| 1.4.0 | RSS site enable/disable toggle — per-site `enabled` flag in `rss-sites.json` / `rss-sites_json.template` |
| 1.4.0 | Disabled sites excluded from RSS fetch/cache in `/api/search` and `/api/suggested-keywords/generate` |
| 1.4.0 | Disabled sites excluded from the main search page site checklist, region filter, and previews |
| 1.4.0 | RSS Site Editor: toggle switch per site row (instant save) + Enabled field in edit form |
| 1.4.0 | RSS Site Editor: status filter (Enabled / Disabled / Any, default Enabled) alongside region filter |
| 1.4.0 | About layer on main page — toolbar button opens a modal with app description, version (sourced from `APP_VERSION` constant), developer credit, "100% Vibe Coded" badge, and GitHub/portfolio links (open in new tab) |
| 1.4.0 | Fixed RSS per-feed article cap hardcoded at 50 — now a configurable `rss.maxArticlesPerFeed` setting (default 200), fixing high-volume feeds (e.g. HK01) appearing truncated under Week/All Time |
| 1.4.0 | Added feed-truncation notice — SSE progress message during search + second line in the News Preview footer, so users see when a feed hit the cap and where to raise it |
| 1.5.0 | **Remote AI Processor reasoning engine** — `AI_ENGINE` env var (`local` default \| `remote_ai_processor`) lets `callAI()` route summaries/keywords/tags to a self-hosted Remote AI Processor hub instead of local/cloud Ollama, so a resource-constrained host (e.g. Raspberry Pi) can still use large 14B/30B+ reasoning models run elsewhere on the network |
| 1.5.0 | New `config.js` vars: `AI_PROCESSOR_MODE` (default `thinking-small`), `AI_CONTEXT_WINDOW` (default `16384`), `REMOTE_PROCESSOR_URL`, `REMOTE_PROCESSOR_API_KEY`, `REMOTE_PROCESSOR_CLIENT_ID` |
| 1.5.0 | `lib/ai.js`: `callAI()` branches on `AI_ENGINE`; new internal `callRemoteAI()` talks to the processor's `/api/v1/process/batch` over HTTPS with self-signed-cert tolerance, using the existing `node-fetch` dependency — no new npm packages added |
| 1.5.0 | `lib/ai.js`: new `isAIReady()` export — engine-aware replacement for routes that previously gated on a raw `AI_API_KEY` check, which was only valid for `AI_ENGINE="local"` and would have incorrectly blocked requests under the remote engine |
| 1.5.0 | `routes/keywords.js` and `routes/collection.js` updated to guard on `isAIReady()` instead of `AI_API_KEY` directly |
| 1.5.0 | Embedding (`lib/embedding.js`) confirmed and documented as always-local — deliberately has no `AI_ENGINE` branch, so semantic search keeps working standalone with no third-party calls regardless of the reasoning engine chosen |
| 1.5.0 | Decision: no automatic fallback from remote engine to local on failure — a remote failure surfaces as a normal `callAI()` error through the existing error-message UI, which was judged clear enough signal without adding fallback/health-check complexity |
| 1.5.1 | **`embedModel` column** on the `collection` table (`db/collectionDb.js`, auto-migrated) — stamped on every vector write (`POST /api/collection`, `POST /api/collection/embed`, `POST /api/collection/update-vector`) so a later `EMBED_MODEL` swap can be detected per-row |
| 1.5.1 | New `GET /api/collection/embed-status` — reports clippings current / stale / missing relative to the active `EMBED_MODEL` |
| 1.5.1 | New `POST /api/collection/rebuild-vectors` (SSE progress) — bulk re-embed, defaults to `onlyStale: true` (only stale/missing rows), batches DB writes every 20 rows |
| 1.5.1 | My Clippings: embed-status banner + "🔁 Rebuild Vectors" button (`collection.html`/`.css`/`.js`) — shown automatically whenever drift from the active `EMBED_MODEL` is detected; deliberately one button only, no separate "force full rebuild" control |
| 1.5.1 | **`EMBED_MODEL_STRICT`** env var (default `true`) — restricts `EMBED_MODEL` to the qwen3-embedding family; server refuses to start (`process.exit(1)`) otherwise, with a detailed explanation printed to console; opt-out via `EMBED_MODEL_STRICT=false` |
| 1.5.1 | Measured evidence for the restriction above: same irrelevant query/article pair scored 17% on `qwen3-embedding:8b` (correct) vs 50% on `nomic-embed-text` and 63% on `embeddinggemma-2:570m` (both wrong) — a real, documented anisotropy effect, not a bug |
| 1.5.1 | `lib/embedding.js` task-prefix table (`EMBED_PREFIXES`) for qwen3-embedding, embeddinggemma, nomic-embed-text, mxbai-embed-large, bge-large, and multilingual-e5 — only consulted when `EMBED_MODEL_STRICT=false`; adding a new model going forward is a one-entry table addition, not a code change |
| 1.5.1 | Fixed — embedding models other than qwen3-embedding were previously sent raw, unprefixed text regardless of whether their own model card documents a required query/document prefix, silently degrading retrieval quality for any asymmetric model run under `EMBED_MODEL_STRICT=false` |
| 1.5.1 | Fixed — `APP_VERSION` constant in `public/js/index.js` had drifted behind `RELEASE_NOTE.md` (stuck at `1.4.0` through the 1.5.0 release) — resynced to `1.5.1` |
| 1.5.1 | Startup log now prints the active embed policy (`🔒 Embed policy: qwen3-embedding only` / `⚠️ unrestricted`) |

---

## 🗺️ Planned

| Priority | Task |
|---|---|
| High | Scheduled auto-scan with daily digest |
| High | Duplicate / same-story detection across sites |
| Medium | Sentiment analysis per result |
| Medium | Telegram / WhatsApp digest bot |
| Low | History browser UI |

---

## 💡 Ideas (not yet scheduled)

- Multi-user support with per-user clippings
- Browser extension for one-click clipping
- Dark / light theme toggle
- Mobile app wrapper
- **Route embedding to the Remote AI Processor too** (separate `EMBED_ENGINE` switch, independent of `AI_ENGINE`) — deliberately deferred from 1.5.0. Needs: (a) a one-time re-embed pass for everything already in `collection.db`, since the processor's `embed` mode (`nomic-embed-text`) produces vectors in a different space than the local `EMBED_MODEL` (`qwen3-embedding:8b`) and the two are not comparable via cosine similarity; (b) a latency check, since embedding runs on a hot path (per-article during live `/api/search` streaming) backed by an in-memory cache that a network hop would undercut. Worth revisiting only if local embedding performance on the host device (e.g. Raspberry Pi) actually becomes a bottleneck in practice.
  **Update (1.5.1):** this deferral is now backed by measured data, not just a latency concern — swapping the local embed model away from the qwen3-embedding family (tested with `nomic-embed-text` and `embeddinggemma-2:570m`) produced scores for a *clearly irrelevant* query/article pair (50–63%) well above what `qwen3-embedding:8b` correctly gives the same pair (17%). Different embedding models have different baseline cosine-similarity "floors" (anisotropy) even for unrelated text, so scores are not comparable across models or across a local/remote split unless both sides use the same model family. Routing embedding to the Remote AI Processor's own model would reproduce this exact failure mode for every clipping scored against it — reinforcing that this idea stays deferred until the processor can guarantee a matching embedding model, not just acceptable latency.
- **Remote-engine health check + auto-fallback + "connected to remote/local" status badge** — considered alongside 1.5.0 and explicitly not built. Reasoning: fallback risks a silent quality drop (large remote model → small local model) with no visible signal unless paired with fallback logging and a status UI; a naive per-request health check adds latency while the processor is down; and a background poller + status endpoint + frontend badge is meaningful added surface for a problem the existing error-message UI already handles adequately (a failed call returns a clear error). Revisit only if in practice the plain error message proves insufficient.

---

> See `PROJECT_MAP.md` for architecture, file responsibilities and dependency rules.
> See `RELEASE_NOTE.md` for detailed per-version changelogs.

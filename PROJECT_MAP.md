# PROJECT_MAP.md — newsLookup Gen2
> Paste this file at the start of any new AI chat to instantly establish full system context.
> Then feed individual files only when needed. **Do not dump all files at once.**

**Companion documents:**
- `ROADMAP.md` — planned features and completed milestones
- `RELEASE_NOTE.md` — detailed per-version changelogs
- `README.md` — setup guide, configuration reference, API endpoints

---

## 🗺 What This App Does
A local news search engine that:
1. Fetches RSS feeds from configurable news sites
2. Uses a **local Ollama embedding model** (restricted to the qwen3-embedding family by default) to semantically match articles to user queries
3. Streams matched results in real-time via SSE
4. Lets users save articles to a **clippings collection** with AI-generated summaries and tags
5. Suggests trending keywords from today's headlines via an AI reasoning model
6. Exposes a **runtime settings system** — all tuneable parameters stored in a JSON file, manageable via REST API and a settings UI page
7. Can route reasoning calls (summaries, keywords, tags) to either local/cloud Ollama **or** a self-hosted **Remote AI Processor** hub, selectable via one env var — embedding always stays local either way
8. Tracks which embedding model produced each stored clipping vector, and can detect + re-embed clippings left stale by an `EMBED_MODEL` change

---

## 🏗 File Structure & Responsibility

```
newsLookup/
│
├── server.js               # Entry point. Calls loadSettings() FIRST, then loads
│                           # sites JSON, inits DBs, mounts all routers, starts Express.
│                           # Imports getSetting() for startup log (embed threshold).
│                           # Imports EMBED_MODEL_STRICT from config.js to print the
│                           #   active embed policy line on startup.
│                           # GOTCHA: importing routes/search.js transitively imports
│                           #   lib/embedding.js, which runs its EMBED_MODEL_STRICT
│                           #   enforcement check (possible process.exit(1)) BEFORE
│                           #   app.listen() — a bad EMBED_MODEL fails fast at import
│                           #   time, not on first search request.
│
├── config.js               # Single source of truth for all env vars:
│                           # AI_MODEL, AI_API_KEY, AI_BASE_URL (cloud/local AI)
│                           # AI_ENGINE, AI_PROCESSOR_MODE, AI_CONTEXT_WINDOW,
│                           #   REMOTE_PROCESSOR_URL, REMOTE_PROCESSOR_API_KEY,
│                           #   REMOTE_PROCESSOR_CLIENT_ID (Remote AI Processor)
│                           # EMBED_MODEL, EMBED_BASE_URL (local embedding — always local,
│                           #   NEVER affected by AI_ENGINE)
│                           # EMBED_MODEL_STRICT (default true) — gate consulted by
│                           #   lib/embedding.js at module load; see its GOTCHA below.
│                           # DB_PATH, COLLECTION_PATH, SITES_PATH, PROFILES_PATH
│                           # NOTE: secrets/infra only — tuneable runtime values
│                           #       live in config/app-settings.json instead.
│                           # REMOVED: EMBED_THRESHOLD, RSS_CACHE_TTL (moved to app-settings.json)
│
├── rss-sites_json.template  # Master copy of the sites list. Tracked in Git.
│                           # Copied to rss-sites.json by the setup scripts on first
│                           # install. Each entry: { name, region, rss, enabled }.
│                           # Update this file (not just rss-sites.json) when adding
│                           # a site that should ship with the app by default.
│
├── rss-sites.json          # User's live sites list (path from SITES_PATH in config.js).
│                           # NOT tracked in Git — created from the template above.
│                           # Read/written via GET/PUT /api/sites in routes/search.js.
│                           # enabled:false sites are skipped by fetchRSS() callers —
│                           # missing the field is treated as enabled (enabled !== false).
│
├── config/
│   ├── app-settings.default.json
│   │                       # Canonical defaults + full _meta schema.
│   │                       # Tracked in Git — update this when adding new settings.
│   │                       # Never modified by the running app.
│   │
│   └── app-settings.json   # User's live runtime values. NOT tracked in Git.
│                           # Auto-created from app-settings.default.json on first boot.
│                           # lib/settings.js deep-merges: defaults first, user values on top.
│                           # DO NOT store secrets here — env vars only for those.
│                           # search.embedThreshold range: 0.4–0.9 (slider range matches)
│
├── db/
│   ├── articlesDb.js       # SQLite: articles table (search history) +
│   │                       # suggested_keywords_cache table.
│   │                       # Exports: db, initDB(), saveDB(),
│   │                       #          insertArticle(), dateFilterSQL()
│   │
│   └── collectionDb.js     # SQLite: collection table (saved clippings) +
│                           # summary_cache table.
│                           # Exports: collectionDb, initCollectionDB(),
│                           #          saveCollectionDB(),
│                           #          getCachedSummary(), cacheSummary()
│                           # collection table includes thumbnail TEXT column AND
│                           #   embedModel TEXT column (added 1.5.1).
│                           # Auto-migration: ALTER TABLE ADD COLUMN thumbnail,
│                           #   ALTER TABLE ADD COLUMN embedModel — both run on
│                           #   every boot (try/catch-wrapped), safe no-op if already exists.
│                           # embedModel stores which EMBED_MODEL produced the row's
│                           #   stored vector, so a model swap can be detected per-row
│                           #   by routes/collection.js's embed-status/rebuild-vectors.
│
├── lib/
│   ├── settings.js         # Runtime settings manager.
│   │                       # Loads app-settings.default.json (Git) as base, then
│   │                       # merges app-settings.json (user) on top at startup.
│   │                       # Keeps in-memory copy for synchronous reads.
│   │                       # Exports: loadSettings(), getSetting(dotPath),
│   │                       #          setSetting(dotPath, value), getAllSettings(),
│   │                       #          getSchema(), resetToDefaults()
│   │                       # RULE: getSetting() is synchronous — safe on hot paths.
│   │                       # RULE: No imports from routes/* or db/*.
│   │                       # RULE: flushToDisk() only writes app-settings.json (never default).
│   │                       # Supported types: integer, float, boolean, select.
│   │                       #   select: validates value is in meta.options array.
│   │
│   ├── embedding.js        # Local Ollama embed client (ollamaLocal).
│   │                       # In-memory: rssCache, articleVectorCache, embedCache.
│   │                       # Exports: getEmbedding(), cosineSimilarity(),
│   │                       #          isRelevant(), getRssCacheAge()
│   │                       # NOTE: isRelevant() logs articles scoring ≥30% to console
│   │                       #       (debug only — does not affect returned results)
│   │                       # GOTCHA: Intentionally has NO AI_ENGINE branch — embedding
│   │                       #   always runs on local Ollama (EMBED_MODEL/EMBED_BASE_URL),
│   │                       #   even when AI_ENGINE="remote_ai_processor". This keeps
│   │                       #   semantic search working standalone on a Raspberry Pi,
│   │                       #   and avoids mixing embedding vectors from two different
│   │                       #   models in the same vector space (collection.db vectors
│   │                       #   would become incompatible with each other). Routing
│   │                       #   embedding to the Remote AI Processor's own `embed` mode
│   │                       #   was deliberately deferred — see ROADMAP.md.
│   │                       # EMBED_MODEL_STRICT ENFORCEMENT (1.5.1): at module load,
│   │                       #   checks EMBED_MODEL.toLowerCase().includes("qwen3-embedding").
│   │                       #   If false and EMBED_MODEL_STRICT (from config.js) is true
│   │                       #   (default) → console.error() with a full explanation, then
│   │                       #   process.exit(1). This runs BEFORE any route is mounted —
│   │                       #   see server.js GOTCHA. If EMBED_MODEL_STRICT=false, logs a
│   │                       #   console.warn() instead and continues.
│   │                       # EMBED_PREFIXES (1.5.1): a model-family → {query(text),
│   │                       #   document(text)} prefix-function table, covering
│   │                       #   qwen3-embedding, embeddinggemma, nomic-embed-text,
│   │                       #   mxbai-embed-large, bge-large, multilingual-e5. Resolved
│   │                       #   once at module load (resolveEmbedPrefixFamily(), substring
│   │                       #   match against EMBED_MODEL.toLowerCase()) into
│   │                       #   activePrefixFamily, which getEmbedding() calls instead of
│   │                       #   the old inline isQwen3 ternary. Only reachable in practice
│   │                       #   when EMBED_MODEL_STRICT=false, since the strict gate above
│   │                       #   otherwise forces EMBED_MODEL into the qwen3-embedding branch.
│   │                       #   Adding a new supported model family is a one-entry addition
│   │                       #   to this table, not a code change elsewhere.
│   │                       # WHY THE RESTRICTION EXISTS: different embedding models have
│   │                       #   different non-zero baseline cosine-similarity "floors" even
│   │                       #   for totally unrelated text (anisotropy) — absolute scores
│   │                       #   are NOT comparable across model families. Measured: the same
│   │                       #   clearly-irrelevant query/article pair scored 17% (correct)
│   │                       #   on qwen3-embedding:8b, but 50% on nomic-embed-text and 63%
│   │                       #   on embeddinggemma-2:570m. See RELEASE_NOTE.md 1.5.1.
│   │
│   ├── rss.js              # RSS fetch + in-process cache.
│   │                       # TTL read live via getSetting('rss.cacheTtlMinutes') —
│   │                       # settings UI changes take effect immediately, no restart.
│   │                       # Exports: fetchRSS(), fetchRSSFromNet(), extractThumbnail()
│   │                       # Per-feed item cap read live via getSetting('rss.maxArticlesPerFeed')
│   │                       #   (default 200) — replaces an old hardcoded 50 that silently
│   │                       #   truncated high-volume feeds (e.g. HK01's 234 items) regardless
│   │                       #   of date filter chosen on the frontend.
│   │                       # fetchRSSFromNet() stamps a `totalAvailable` property on the
│   │                       #   returned array (true <item> count before truncation) so
│   │                       #   callers can detect/report truncation. Not a real array index —
│   │                       #   invisible to JSON.stringify/.map/.filter.
│   │                       # extractThumbnail(): 5-pattern priority chain —
│   │                       #   media:thumbnail → media:content → enclosure →
│   │                       #   plain <image> URL → first <img> in description HTML
│   │                       # GOTCHA: XML_PARSER_OPTIONS must have ignoreAttributes:false
│   │                       #   and attributeNamePrefix:"@_" — without these, all feed
│   │                       #   attributes (url, type, medium) are silently discarded.
│   │                       # NOTE: takes whatever site object it's given — does NOT
│   │                       #   know about enabled/disabled. Callers (routes/search.js,
│   │                       #   routes/keywords.js) filter disabled sites out of
│   │                       #   targetSites BEFORE calling fetchRSS(), so disabled
│   │                       #   sites are never fetched or cached.
│   │
│   └── ai.js               # AI engine for summaries, keyword extraction, tag suggestions.
│                           # Exports: callAI(), stripHtml(), isAIReady(),
│                           #          loadModelProfiles(), getModelOptions()
│                           # ⚠ ollama npm package MUST stay at ^0.5.0 —
│                           #   newer versions load browser.mjs under Node ESM,
│                           #   causing fetch failed on all AI calls.
│                           # ENGINE SWITCH: callAI() branches on config.AI_ENGINE:
│                           #   "local" (default) — unchanged ollama.chat() path, via
│                           #     AI_MODEL/AI_API_KEY/AI_BASE_URL + model-profiles.json.
│                           #   "remote_ai_processor" — delegates to an internal
│                           #     callRemoteAI(), which POSTs to a self-hosted Remote
│                           #     AI Processor's /api/v1/process/batch endpoint
│                           #     (mode=AI_PROCESSOR_MODE, num_ctx=AI_CONTEXT_WINDOW).
│                           #     Uses node-fetch (already a dependency) + a
│                           #     self-signed-cert-tolerant https.Agent — no new
│                           #     npm packages added for this.
│                           #     model-profiles.json / getModelOptions() are NOT
│                           #     consulted in this branch.
│                           # GOTCHA: Does NOT auto-fallback between engines on failure
│                           #   (deliberate — see ROADMAP.md "Ideas" for why this was
│                           #   considered and declined). A remote failure propagates
│                           #   up uncaught, same as a local Ollama failure always has.
│                           # <think>...</think> stripping applies to either engine's
│                           #   raw response, in one place, after the branch.
│                           # isAIReady(): engine-aware replacement for routes that used
│                           #   to check `AI_API_KEY` directly as a pre-flight guard —
│                           #   that check was only meaningful for AI_ENGINE="local" and
│                           #   would incorrectly block requests under
│                           #   AI_ENGINE="remote_ai_processor" (which needs
│                           #   REMOTE_PROCESSOR_URL instead). Routes should call this,
│                           #   not read AI_API_KEY from config.js directly.
│
├── routes/
│   ├── settings.js         # GET    /api/settings          — full settings object
│   │                       # GET    /api/settings/schema   — flattened schema for UI
│   │                       # GET    /api/settings/:domain  — one domain object
│   │                       # PATCH  /api/settings/:domain  — partial update + disk flush
│   │                       # POST   /api/settings/reset    — restore all defaults
│   │
│   ├── search.js           # POST /api/search (SSE stream, embed + keyword fallback)
│   │                       # GET  /api/sites, PUT /api/sites
│   │                       # GET  /api/test-rss, /api/debug-embed,
│   │                       #      /api/embed-config, /api/cache-status
│   │                       # POST /api/cache-refresh
│   │                       # Needs init(sites) called by server.js
│   │                       # THRESHOLD: uses slider value directly — NO auto-scaling.
│   │                       #   effectiveThreshold = threshold (from request body)
│   │                       #   tokenToThreshold() and autoAdjustThreshold() REMOVED.
│   │                       # SITE SCHEMA: { name, region, rss, enabled }. targetSites
│   │                       #   filters out enabled:false BEFORE fetchRSS() is called —
│   │                       #   disabled sites are never fetched, never cached, never
│   │                       #   scored. s.enabled !== false treats missing field as enabled.
│   │                       # /api/test-rss shares the same getSetting('rss.maxArticlesPerFeed')
│   │                       #   cap as fetchRSSFromNet() (was an independent hardcoded 50) and
│   │                       #   returns totalAvailable alongside articles.
│   │                       # Both /api/search loops (keyword fallback + main embedding) send
│   │                       #   an SSE progress message when articles.totalAvailable >
│   │                       #   articles.length, telling the user a feed was truncated.
│   │                       # NOTE: embedding calls in this route are unaffected by AI_ENGINE —
│   │                       #   always local, via lib/embedding.js.
│   │
│   ├── history.js          # GET  /api/history   (filter, search, date)
│   │                       # DELETE /api/history
│   │
│   ├── summarise.js        # POST /api/summarise
│   │                       # 3-level fallback: full page → RSS desc → title only
│   │                       # Writes to summary_cache in collectionDb
│   │                       # Calls callAI() with no engine-awareness of its own — just
│   │                       #   gets whichever engine config.AI_ENGINE selects. No
│   │                       #   AI_API_KEY/isAIReady() guard in this file (never had one).
│   │
│   ├── collection.js       # Full CRUD for /api/collection/*
│   │                       # Includes: save, embed, update-vector, search (semantic),
│   │                       #           suggest-tags, patch tags, delete, export/import,
│   │                       #           embed-status, rebuild-vectors (new in 1.5.1)
│   │                       # suggest-tags reads threshold via getSetting() — not hardcoded
│   │                       # suggest-tags guards on isAIReady() (lib/ai.js), not a direct
│   │                       #   AI_API_KEY check — see lib/ai.js GOTCHA above.
│   │                       # embed/update-vector/search always use local embedding
│   │                       #   (lib/embedding.js) — unaffected by AI_ENGINE.
│   │                       # Imports EMBED_MODEL from config.js; every vector-writing
│   │                       #   path (POST /, POST /embed, POST /update-vector) now also
│   │                       #   stamps the collection row's embedModel column with the
│   │                       #   CURRENT EMBED_MODEL — this is what lets embed-status and
│   │                       #   rebuild-vectors detect drift later.
│   │                       # GET /embed-status: SELECT vector, embedModel FROM collection;
│   │                       #   tallies current/stale/missing counts relative to EMBED_MODEL;
│   │                       #   returns { currentModel, total, current, stale, missing }.
│   │                       #   Drives the banner in public/js/collection.js.
│   │                       # POST /rebuild-vectors (SSE): body { onlyStale = true }.
│   │                       #   Selects all rows, optionally filters to rows where
│   │                       #   !vector || embedModel !== EMBED_MODEL when onlyStale is true.
│   │                       #   Re-embeds via getEmbedding(title + " " + summary) (falls back
│   │                       #   to title-only if no summary), writes vector + embedModel,
│   │                       #   updates the in-memory articleVectorCache, batches
│   │                       #   saveCollectionDB() every 20 rows plus once at the end.
│   │                       #   Streams progress/error/done SSE events — same pattern as
│   │                       #   routes/search.js. onlyStale defaults to true and the UI has
│   │                       #   only one button wired to it (no separate "force full
│   │                       #   rebuild" control) — onlyStale=false remains callable via the
│   │                       #   API for future use, just not exposed in the UI.
│   │
│   └── keywords.js         # GET  /api/suggested-keywords  (read cache)
│                           # POST /api/suggested-keywords/generate (AI + RSS titles)
│                           # maxSuggested read live via getSetting() — not hardcoded
│                           # Needs init(sites) called by server.js
│                           # FILTER: keywords with count=0 are dropped before saving —
│                           #   only keywords that appear in ≥1 actual headline are kept.
│                           #   Prevents AI hallucinated keywords from appearing in UI.
│                           # MAX_TITLES_FOR_AI — configurable via getSetting("keywords.maxTitlesForAI").
│                           #   Replaces old hardcoded value. Adjustable per model via Settings screen.
│                           #   When total titles > cap, a random sample is taken so all
│                           #   sites get fair representation (not just first N feeds).
│                           # Same enabled:false filtering as routes/search.js — disabled
│                           #   sites' headlines never reach targetSites or the AI prompt.
│                           # /generate guards on isAIReady() (lib/ai.js), not a direct
│                           #   AI_API_KEY check — see lib/ai.js GOTCHA above.
│
├── setup-windows.ps1       # Windows setup script. Checks Node/Ollama versions,
│                           # prompts Cloud or Local mode, pulls embed + AI models,
│                           # runs npm install, creates .env.
│
├── setup-linux.sh          # Linux setup script. Same flow as setup-windows.ps1
│                           # but uses bash, systemd service instructions, and ufw
│                           # firewall guidance.
│
├── uninstall-windows.ps1   # Windows uninstall script. Stops Ollama, uninstalls via
│                           # winget, optionally deletes model folder + project config
│                           # files (.env, rss-sites.json, node_modules).
│
├── uninstall-linux.sh      # Linux uninstall script. Same flow as uninstall-windows.ps1
│                           # but uses systemd/pkill and rm for cleanup.
│
└── public/
    │
    │   # ── Shared (loaded by ALL pages) ───────────────────────────
    ├── common/
    │   ├── common.css      # Design tokens (:root), reset, body, header, .logo, scrollbar.
    │   │                   # Single source of truth — fixes token drift that existed in
    │   │                   # settings.html (was --bg:#0e0f11 vs others #0d0f12).
    │   └── common.js       # Shared utilities: esc(s) HTML-escape function.
    │
    │   # ── Page-specific CSS ────────────────────────────────────────
    ├── css/
    │   ├── index.css       # All styles for index.html (layout, chat, results, modals,
    │   │                   # keywords bar, mobile cards, responsive breakpoints).
    │   │                   # About modal: .about-overlay/.about-box/.about-avatar etc. —
    │   │                   #   reuses var(--bg2)/var(--border)/var(--accent)/var(--mono)
    │   │                   #   design tokens from common.css; z-index 400 (highest modal).
    │   ├── collection.css  # All styles for collection.html (cards, tag editor,
    │   │                   # tag autocomplete, filters, responsive). Now also includes
    │   │                   # .embed-banner / .embed-banner.show / .embed-banner .btn
    │   │                   # (yellow/tag-colored banner matching existing
    │   │                   # --tag-bg/--tag-border/--tag-color tokens).
    │   ├── editor.css      # All styles for editor.html (site list, form fields,
    │   │                   # test result panel, duplicate modal, responsive).
    │   └── settings.css    # All styles for settings.html (topbar, domain cards,
    │                       # setting rows, sliders, toggles, skeleton loader).
    │
    │   # ── Page-specific JS ─────────────────────────────────────────
    ├── js/
    │   ├── index.js        # All JS for index.html: search (SSE streaming), results
    │   │                   # table + mobile cards, sort/export, suggested keywords,
    │   │                   # history panel, summary modal, preview modal, About modal,
    │   │                   # clip, sidebar toggle, drag-select, cache status.
    │   │                   # APP_VERSION / APP_DESCRIPTION — constants at top of file
    │   │                   #   (single source of truth for the About modal). Bump
    │   │                   #   APP_VERSION here on every release. Currently '1.5.1'.
    │   │                   # openAboutModal() / closeAboutModal() / closeAboutOverlay()
    │   │                   #   — same overlay+open-class+Escape pattern as summary/
    │   │                   #   history/preview modals.
    │   │                   # AUTO-RETRY: zero results → retries at 30% threshold.
    │   │                   # showKwError(msg) — displays AI error in keyword area
    │   │                   #   when /generate returns error or empty keywords.
    │   │                   # loadSites(): filters allSites to enabled !== false right
    │   │                   #   after fetching /api/sites — disabled sites never appear
    │   │                   #   in the checklist, region dropdown, drag-select, or any
    │   │                   #   preview (Today/Yesterday/Week/All Time), and are never
    │   │                   #   included in the `sites` array sent to /api/search.
    │   │                   # loadPreviewCapNotice(): fetches /api/settings/rss on page load
    │   │                   #   and writes the live maxArticlesPerFeed value into the second
    │   │                   #   line of the preview modal footer (#previewCapNotice).
    │   │                   # NOTE: no AI-engine status indicator on this page — a failed
    │   │                   #   remote call surfaces via the existing error-message UI
    │   │                   #   (e.g. showKwError), which was judged sufficient signal;
    │   │                   #   a dedicated "connected to remote/local" badge was
    │   │                   #   considered and deliberately not built — see ROADMAP.md.
    │   │                   # NOTE: no embed-status banner on this page either — that
    │   │                   #   lives only in collection.js, since the threshold here
    │   │                   #   already comes straight from /api/embed-config.
    │   ├── collection.js   # All JS for collection.html: load/filter/render clippings,
    │   │                   # AI search, tag editor + autocomplete + AI suggestions,
    │   │                   # summarise, export/import, re-embed missing vectors.
    │   │                   # checkEmbedStatus() — fetches GET /api/collection/embed-status
    │   │                   #   on init; renderEmbedBanner(data) toggles the
    │   │                   #   #embedStatusBanner .show class and builds its HTML
    │   │                   #   (including the "🔁 Rebuild Vectors" button) only when
    │   │                   #   stale/missing > 0.
    │   │                   # rebuildVectors(onlyStale = true) — POSTs to
    │   │                   #   /api/collection/rebuild-vectors, reads the SSE stream
    │   │                   #   manually via res.body.getReader(), and reuses the
    │   │                   #   existing #importProgress / #importProgressBar /
    │   │                   #   #importProgressText elements (the same ones used for
    │   │                   #   import/re-embed) rather than introducing new progress UI.
    │   │                   #   Only one button calls this (onlyStale always true from
    │   │                   #   the UI) — see routes/collection.js note above.
    │   │                   # Init calls checkEmbedStatus() alongside the existing
    │   │                   #   loadAll(); checkUnembedded();.
    │   ├── editor.js       # All JS for editor.html: site list CRUD, RSS test,
    │   │                   # duplicate feed finder, dirty tracking, toast notifications.
    │   │                   # Enable/disable: toggle switch per site row (instant save via
    │   │                   #   PUT /api/sites on change) + Enabled toggle in edit form.
    │   │                   #   Status filter (Enabled/Disabled/Any, default Enabled)
    │   │                   #   combines with region + name search in renderList().
    │   │                   #   New sites default to enabled:true.
    │   └── settings.js     # All JS for settings.html: schema-driven card render,
    │                       # boolean toggles, numeric sliders, save/reset.
    │
    │   # ── HTML (structure only — no inline CSS or JS) ──────────────
    ├── index.html          # Main search UI. Loads: common.css → index.css → common.js → index.js
    │                       # Toolbar: Thumbnails | Clippings | History | Settings | Clear | About.
    │                       # Similarity slider: 40%–90%, default 50%, step 5%.
    │                       #   Shows "score ≥ N%" label. Value sent directly as threshold.
    │                       #   NO auto-scaling — slider value = effective threshold.
    │                       # Preview modal footer (#previewFooter): two-line layout forced via
    │                       #   inline flex-direction:column — line 1 is the static "click to
    │                       #   open" hint, line 2 (#previewCapNotice) shows the live
    │                       #   rss.maxArticlesPerFeed cap, populated by loadPreviewCapNotice().
    │                       # About modal (#aboutOverlay): app name, version, description,
    │                       #   developer avatar/credit, "100% Vibe Coded" badge, GitHub +
    │                       #   portfolio links (target="_blank"). Content populated from
    │                       #   APP_VERSION / APP_DESCRIPTION constants in index.js on open —
    │                       #   not hardcoded in the HTML.
    ├── collection.html     # Saved clippings manager ("My Clippings").
    │                       # Loads: common.css → collection.css → common.js → collection.js
    │                       # #embedStatusBanner <div> sits right after .results-header,
    │                       #   before #importProgress — populated/shown by
    │                       #   renderEmbedBanner() in collection.js.
    ├── settings.html       # App settings UI — auto-renders from /api/settings/schema.
    │                       # Loads: common.css → settings.css → common.js → settings.js
    │                       # Grouped cards per domain, sliders + toggles per type,
    │                       # per-row save, reset-all button.
    │                       # hidden:true items in _meta are filtered out before rendering.
    └── editor.html         # RSS site editor.
                            # Loads: common.css → editor.css → common.js → editor.js
                            # Status filter dropdown (Enabled/Disabled/Any, default
                            #   Enabled) alongside the existing region filter.
```

---

## 🔗 Dependency Flow
```
config.js
  └── config/app-settings.default.json  ← base defaults, loaded by lib/settings.js at startup
  └── config/app-settings.json          ← user values, merged on top by lib/settings.js
  └── lib/settings.js           ← no db/routes imports; synchronous reads
  └── db/articlesDb.js
  └── db/collectionDb.js        ← collection table now also has embedModel TEXT column
        └── lib/embedding.js    ← uses ollamaLocal (local Ollama) — always, regardless of AI_ENGINE
        │                          reads EMBED_MODEL_STRICT from config.js at module load;
        │                          may process.exit(1) before any route mounts (see server.js GOTCHA)
        └── lib/rss.js          ← uses rssCache from embedding.js; TTL via getSetting()
        └── lib/ai.js           ← uses ollama (local/cloud) OR Remote AI Processor,
        │                          selected by AI_ENGINE at call time inside callAI()
              └── routes/settings.js   ← lib/settings.js only
              └── routes/search.js     ← threshold passed directly from request body
              └── routes/history.js
              └── routes/summarise.js
              └── routes/collection.js ← getSetting() for suggestedTagsThreshold;
              │                          isAIReady() from lib/ai.js for suggest-tags guard;
              │                          imports EMBED_MODEL from config.js to stamp
              │                          embedModel on every vector write and to compute
              │                          embed-status / rebuild-vectors drift
              └── routes/keywords.js   ← getSetting() for maxSuggested;
              │                          isAIReady() from lib/ai.js for /generate guard
                    └── server.js  ← calls loadSettings() + getSetting() before mounting routes;
                                      imports EMBED_MODEL_STRICT from config.js for the
                                      startup embed-policy log line
```
> **Rule:** Routes import from `lib/` and `db/`. Libs never import from routes. No circular deps.
> **Rule:** `config.js` = secrets + infra (env vars). `app-settings.json` = tuneable runtime values. Never overlap.
> **Rule:** All tuneable values must use `getSetting()` at call time — never cache at module load.
> **Rule:** Threshold is always passed from the client slider — backend never overrides or scales it.
> **Rule:** `app-settings.default.json` is the Git-tracked canonical schema. `app-settings.json` is the user's live file — never commit it.
> **Rule:** Embedding (`lib/embedding.js`) never reads `AI_ENGINE` — it is always local, independent of which engine `callAI()` uses.
> **Rule:** Routes gate AI availability via `isAIReady()` from `lib/ai.js`, never by reading `AI_API_KEY` from `config.js` directly — that check is only valid for `AI_ENGINE="local"`.
> **Rule:** `EMBED_MODEL` must stay within the `qwen3-embedding` family unless `EMBED_MODEL_STRICT=false` is explicitly set — absolute cosine-similarity scores are not comparable across embedding model families (anisotropy). See `lib/embedding.js` GOTCHA above and `RELEASE_NOTE.md` 1.5.1.
> **Rule:** Every write to `collection.vector` (save, embed, update-vector, rebuild-vectors) must also write the current `EMBED_MODEL` to `collection.embedModel` in the same statement — this is the only way embed-status/rebuild-vectors can detect drift.

---

## ⚙️ Key Runtime Behaviours

| Behaviour | Where it lives |
|---|---|
| ~~Auto threshold scaling by query word count~~ | **REMOVED** — `tokenToThreshold()` and `autoAdjustThreshold()` deleted |
| Slider value used directly as threshold | `routes/search.js` → `effectiveThreshold = threshold` (no offsets) |
| Slider range: 40%–90%, default 50% | `public/css/index.css` + `public/js/index.js` → slider HTML in index.html, updateThreshold() in index.js |
| Slider label: "score ≥ N%" | `public/js/index.js` → updateThreshold() shows percentage format |
| Auto-retry at 30% on zero results | `public/js/index.js` → done handler retry block (RETRY_THRESHOLD = 0.30) |
| RSS TTL cache (configurable, in-memory) | `lib/rss.js` → `getSetting('rss.cacheTtlMinutes')` read on every fetch |
| **Per-feed article cap (configurable)** | `getSetting('rss.maxArticlesPerFeed')` (default 200, range 50–500) — used by `lib/rss.js fetchRSSFromNet()` and `routes/search.js /api/test-rss`. Replaces an old hardcoded `50` that silently truncated high-volume feeds regardless of date filter. |
| **Feed truncation notice (UI)** | `lib/rss.js` stamps `totalAvailable` on the returned article array → `routes/search.js` sends an SSE progress message when truncated → `public/index.html` `#previewCapNotice` (second line of preview footer) shows the live cap via `loadPreviewCapNotice()` in `index.js` |
| Embedding cache (per title, in-memory) | `lib/embedding.js` (articleVectorCache, embedCache) |
| Keyword fallback when embed model offline | `routes/search.js` → keyword mode branch (hidden in UI, active in backend) |
| 3-level summarise fallback | `routes/summarise.js` |
| Summary dedup cache (SQLite) | `db/collectionDb.js` → summary_cache table |
| Sites list shared across routers | `server.js` → calls `init(sites)` on search + keywords routers |
| Keyword hallucination filter | `routes/keywords.js` → `.filter(k => k.count > 0)` before DB save |
| **AI titles cap (configurable)** | `routes/keywords.js` → `getSetting("keywords.maxTitlesForAI")`; random sample when titles exceed cap. Default 350, range 50–400 (step 50). Tune down for smaller/local models to avoid overload; tune up for better keyword coverage on cloud models. |
| **Keyword error shown in UI** | `public/js/index.js` → `showKwError()` on API error or empty result |
| **Suggested tags threshold (configurable)** | `getSetting('collection.suggestedTagsThreshold')` (default: 80) |
| **Embed threshold (configurable, UI-hidden)** | `getSetting('search.embedThreshold')` (default: 0.5, hidden from settings UI) |
| **Max keywords (configurable)** | `getSetting('keywords.maxSuggested')` (default: 10, range: 10–20) |
| **RSS TTL (configurable)** | `getSetting('rss.cacheTtlMinutes')` (default: 15, range: 15–60 min) |
| **Runtime settings load** | `server.js` → `loadSettings()` before any route mounts |
| **Settings persist to disk** | `lib/settings.js` → flushes to `config/app-settings.json` on every write |
| **Settings UI hidden items** | `hidden:true` in `_meta` → filtered in `settings.html` before render |
| **Thumbnail extraction** | `lib/rss.js` → `extractThumbnail()` — 5-pattern priority, first match wins; multiple tags → first only |
| **Thumbnail size (configurable)** | `getSetting('ui.thumbnailSize')` → body class `.thumb-{size}` → CSS var `--thumb-size`; applies to index.html + collection.html |
| **Thumbnail toggle (session)** | `public/js/index.js` → `toggleThumbnails()` + `sessionStorage('nlg2_showThumbs')`; default shown |
| **Thumbnail persisted in clippings** | `db/collectionDb.js` → `thumbnail TEXT` column; auto-migration on boot |
| **Site enable/disable** | `rss-sites.json` → `enabled` field per site (default true if missing). `routes/search.js` + `routes/keywords.js` filter `targetSites` to `enabled !== false` before any `fetchRSS()` call — disabled sites are never fetched or cached. `public/js/index.js` → `loadSites()` filters `allSites` the same way, so disabled sites never appear in the main page checklist. `editor.js` → toggle switch per row (instant save) + Enabled toggle in edit form + status filter (Enabled/Disabled/Any, default Enabled). |
| **About modal (app info layer)** | `public/index.html` → `#aboutOverlay` markup. `public/js/index.js` → `APP_VERSION` / `APP_DESCRIPTION` constants (top of file, currently `'1.5.1'`) + `openAboutModal()` populates `#aboutVersion`/`#aboutDesc` on open. `public/css/index.css` → `.about-*` rules. Triggered from toolbar button; same overlay/Escape/backdrop-click pattern as other modals. |
| **AI engine selector** | `config.js` → `AI_ENGINE` ("local" default \| "remote_ai_processor"). `lib/ai.js` → `callAI()` branches on it. Does not affect embedding. No settings-UI entry (infra-level, env-var only, by design — not a runtime tuneable). |
| **Remote AI Processor routing** | `config.js` → `AI_PROCESSOR_MODE` (default "thinking-small"), `AI_CONTEXT_WINDOW` (default 16384), `REMOTE_PROCESSOR_URL`, `REMOTE_PROCESSOR_API_KEY`, `REMOTE_PROCESSOR_CLIENT_ID`. `lib/ai.js` → `callRemoteAI()` POSTs to `{REMOTE_PROCESSOR_URL}/api/v1/process/batch`. No automatic fallback to local on remote failure (deliberate — a remote failure surfaces as a normal callAI() error, same UI path as any other AI error). |
| **AI readiness guard** | `lib/ai.js` → `isAIReady()`, engine-aware (checks `AI_API_KEY` for "local", `REMOTE_PROCESSOR_URL` for "remote_ai_processor"). Used by `routes/keywords.js` (`/generate`) and `routes/collection.js` (`/suggest-tags`) in place of a raw `AI_API_KEY` check. |
| **Embed model safety net** | `config.js` → `EMBED_MODEL_STRICT` (default `true`). `lib/embedding.js` → enforced at module load: non-`qwen3-embedding` `EMBED_MODEL` + strict mode = `process.exit(1)` with console explanation; strict mode off = `console.warn()` and continue. `server.js` prints the active policy on startup. Env-var only, no settings-UI entry (infra-level). |
| **Per-model-family embed task prefixes** | `lib/embedding.js` → `EMBED_PREFIXES` table + `resolveEmbedPrefixFamily()` → `activePrefixFamily`, consulted by `getEmbedding()`. Only meaningfully reachable when `EMBED_MODEL_STRICT=false` (otherwise `EMBED_MODEL` is always qwen3-embedding). |
| **Per-clipping embed-model tracking** | `db/collectionDb.js` → `embedModel TEXT` column, auto-migrated. `routes/collection.js` stamps it on every vector write (`POST /`, `POST /embed`, `POST /update-vector`) with the current `EMBED_MODEL`. |
| **Embed status (My Clippings)** | `GET /api/collection/embed-status` (`routes/collection.js`) → `{ currentModel, total, current, stale, missing }`. `public/js/collection.js` → `checkEmbedStatus()` + `renderEmbedBanner()` show `#embedStatusBanner` (`public/collection.html`, styled in `public/css/collection.css`) only when stale/missing > 0. |
| **Vector rebuild (My Clippings)** | `POST /api/collection/rebuild-vectors` (`routes/collection.js`, SSE, body `{ onlyStale = true }`) → re-embeds affected rows, batches `saveCollectionDB()` every 20 rows. `public/js/collection.js` → `rebuildVectors(onlyStale = true)` drives the existing `#importProgress` UI. UI always calls with `onlyStale: true` — no separate "force full rebuild" button exists, though the parameter remains callable via the API. |

---

## 🌐 External Services

| Service | Used for | Config key |
|---|---|---|
| Ollama (local) | Embedding (always) | `EMBED_BASE_URL` (default: localhost:11434), `EMBED_MODEL` (restricted to qwen3-embedding family unless `EMBED_MODEL_STRICT=false`) |
| Ollama (local) | Summaries, keywords, tags (local mode) | `AI_BASE_URL=http://localhost:11434` + `AI_MODEL=qwen2.5:7b` |
| Ollama (cloud) | Summaries, keywords, tags (cloud mode) | `AI_BASE_URL=https://ollama.com` + `AI_API_KEY` |
| Remote AI Processor (self-hosted hub) | Summaries, keywords, tags — only when `AI_ENGINE=remote_ai_processor` | `REMOTE_PROCESSOR_URL`, `AI_PROCESSOR_MODE`, `REMOTE_PROCESSOR_API_KEY`, `REMOTE_PROCESSOR_CLIENT_ID`, `AI_CONTEXT_WINDOW` — never used for embedding |
| RSS feeds | Article source | `rss-sites.json` (managed via `/api/sites`) — only `enabled !== false` sites are fetched |

---

## 🗄 Databases (SQLite via sql.js)

**articles.db** — `db/articlesDb.js`
- `articles` — search history (source, title, link, pubDate, topic, score)
- `suggested_keywords_cache` — AI keyword results keyed by (region, dateFilter)

**collection.db** — `db/collectionDb.js`
- `collection` — saved clippings with vector, tags, summary, score, thumbnail, **embedModel** (which `EMBED_MODEL` produced the stored vector)
- `summary_cache` — deduped summaries keyed by URL

**config/app-settings.json** — `lib/settings.js` (file-backed, not SQLite)

| Key | Default | Range | UI Visible | Notes |
|---|---|---|---|---|
| `collection.suggestedTagsThreshold` | 80 | 0–100 | ✅ | Min AI tag confidence score |
| `search.embedThreshold` | 0.5 | 0.4–0.9 | ❌ hidden | index.html slider controls this at search time |
| `search.keywordFallbackEnabled` | true | boolean | ❌ hidden | Fallback when embed model offline |
| `rss.cacheTtlMinutes` | 15 | 15–60 | ✅ | RSS in-memory cache TTL in minutes |
| `rss.maxArticlesPerFeed` | 200 | 50–500 (step 50) | ✅ | Per-feed article cap (was hardcoded 50) — raise for high-volume sources |
| `keywords.maxSuggested` | 10 | 10–20 | ✅ | Max trending keywords returned |
| `keywords.maxTitlesForAI` | 350 | 50–400 (step 50) | ✅ | Max headlines sent to AI for keyword extraction |
| `ui.thumbnailSize` | medium | small/medium/large/xlarge | ✅ | Article thumbnail size across all pages; CSS variable `--thumb-size` |

> **Note:** `AI_ENGINE`, the `REMOTE_PROCESSOR_*` / `AI_PROCESSOR_MODE` / `AI_CONTEXT_WINDOW` variables, and `EMBED_MODEL_STRICT` are **not** in this table — they're `.env`-only (infra/secrets), per the `config.js` vs `app-settings.json` rule.

---

## 🧩 Context-on-Demand Cheat Sheet

| Task | Files to provide |
|---|---|
| Fix search ranking / threshold logic | `routes/search.js` + `lib/embedding.js` |
| Change how RSS is fetched or cached | `lib/rss.js` |
| **Feed truncated / "why don't I see all articles"** | `lib/rss.js` (`fetchRSSFromNet()` cap + `totalAvailable`) + `routes/search.js` (`/api/test-rss` cap + SSE progress notices) + `config/app-settings.default.json` + `lib/settings.js` (`rss.maxArticlesPerFeed`) + `public/index.html` (`#previewCapNotice`) + `public/js/index.js` (`loadPreviewCapNotice()`) |
| Modify summary levels or caching | `routes/summarise.js` + `db/collectionDb.js` |
| Add a new API route | `server.js` (mount) + new `routes/xxx.js` |
| Change AI model or auth (local/cloud) | `config.js` + `lib/ai.js` + `setup-windows.ps1` + `setup-linux.sh` + `uninstall-windows.ps1` + `uninstall-linux.sh` |
| **Change Remote AI Processor routing (mode, context window, URL/key)** | `config.js` (`AI_ENGINE`, `AI_PROCESSOR_MODE`, `AI_CONTEXT_WINDOW`, `REMOTE_PROCESSOR_*`) + `lib/ai.js` (`callRemoteAI()`) |
| **"AI engine not configured" error on keywords/tags** | `lib/ai.js` (`isAIReady()`) + `routes/keywords.js` / `routes/collection.js` guards |
| Fix collection save / tag logic | `routes/collection.js` |
| Keyword generation changes | `routes/keywords.js` + `lib/ai.js` — note: ollama@0.5.0 only, MAX_TITLES_FOR_AI via `getSetting("keywords.maxTitlesForAI")` |
| Schema changes | `db/articlesDb.js` or `db/collectionDb.js` |
| Env vars / constants | `config.js` only |
| **Add a new tuneable parameter** | `lib/settings.js` (HARDCODED_DEFAULTS) + `config/app-settings.default.json` |
| **Change settings API behaviour** | `routes/settings.js` + `lib/settings.js` |
| **Fix settings UI rendering** | `public/js/settings.js` + `public/css/settings.css` |
| **Hide/show a setting in UI** | `config/app-settings.default.json` → `_meta.hidden: true/false` |
| **Fix index.html threshold/slider** | `public/js/index.js` → updateThreshold() + slider HTML in index.html |
| **Fix zero-results auto-retry** | `public/js/index.js` → done handler retry block (RETRY_THRESHOLD = 0.30) |
| **Fix keyword hallucinations** | `routes/keywords.js` → `.filter(k => k.count > 0)` in keywordsWithCount |
| **Fix thumbnail extraction** | `lib/rss.js` → `extractThumbnail()` — check pattern priority or XML parser options |
| **Change thumbnail size options** | `config/app-settings.default.json` → `ui.thumbnailSize._meta.options` + `public/css/index.css` + `public/css/collection.css` |
| **Fix site enable/disable toggle** | `public/js/editor.js` (toggle + status filter) + `public/css/editor.css` (toggle styles) + `public/editor.html` (status filter dropdown) |
| **Disabled sites still being fetched/searched** | `routes/search.js` + `routes/keywords.js` → check `targetSites` filter (`s.enabled !== false`) |
| **Disabled sites appearing on main page** | `public/js/index.js` → `loadSites()` filter |
| **Add/remove a site that ships by default** | `rss-sites_json.template` (master copy — also update `rss-sites.json` for the current install) |
| **Update planned / completed tasks** | `ROADMAP.md` |
| **Add a release entry** | `RELEASE_NOTE.md` |
| **Update the version shown in the About layer** | `public/js/index.js` → `APP_VERSION` constant (top of file) |
| **Edit the About layer content/links/styling** | `public/index.html` (`#aboutOverlay` markup) + `public/js/index.js` (`APP_VERSION`/`APP_DESCRIPTION` constants, `openAboutModal()`) + `public/css/index.css` (`.about-*` rules) |
| **"Score seems wrong / too high for an unrelated article" after switching embedding models** | `lib/embedding.js` (`EMBED_MODEL_STRICT` enforcement + `EMBED_PREFIXES`) + `config.js` (`EMBED_MODEL_STRICT`) + `.env` (`EMBED_MODEL`) — likely anisotropy, not a bug; see `RELEASE_NOTE.md` 1.5.1 for the measured evidence |
| **Server won't start — "refusing to start" embed error** | `lib/embedding.js` (enforcement block) + `config.js` (`EMBED_MODEL_STRICT`) + `.env` (`EMBED_MODEL`) — either change `EMBED_MODEL` back to a qwen3-embedding model, or deliberately set `EMBED_MODEL_STRICT=false` |
| **Add support for a new embedding model family (prefixes only — not the strict gate)** | `lib/embedding.js` → add one entry to `EMBED_PREFIXES` |
| **Clippings show "stale" in My Clippings / vectors need rebuilding** | `routes/collection.js` (`GET /embed-status`, `POST /rebuild-vectors`) + `public/js/collection.js` (`checkEmbedStatus()`, `renderEmbedBanner()`, `rebuildVectors()`) + `public/collection.html` (`#embedStatusBanner`) + `public/css/collection.css` (`.embed-banner`) + `db/collectionDb.js` (`embedModel` column) |
| **Vector write path missing `embedModel` stamp** | `routes/collection.js` — every `INSERT`/`UPDATE` touching `vector` must also set `embedModel = EMBED_MODEL` (imported from `config.js`) |

---

## 💬 Suggested Chat Openers (copy & paste)

**For a focused fix:**
> "Here is my `PROJECT_MAP.md`. I want to [fix / optimise / add] X.
> Acknowledge the architecture first, then I'll paste the relevant file."

**For a bug hunt:**
> "Here is my `PROJECT_MAP.md`. I'm seeing [symptom]. Based on the map,
> which file is most likely responsible? I'll paste that file next."

**For a new feature:**
> "Here is my `PROJECT_MAP.md`. I want to add [feature].
> Tell me which files I need to create or modify before I paste any code."

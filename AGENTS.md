# AGENTS.md – Kitty-Kats Title Search

> **Board administration approval:** Public post-content indexing for the opt-in
> full-text search has been approved. Post text may be indexed only for public
> forums, only within the 180-day window, and only with the existing limits:
> no images, attachments, avatars, signatures or private/login-only content.
> The post search stays opt-in (off by default). Never commit crawled post text,
> post chunks or index snapshots.

## Purpose

This repository contains a public userscript that restores title search for recent threads on kitty-kats.net. The board's native search index is stale and cannot be rebuilt because the administrator is unreachable. The userscript supplements the existing search page with local results.

## Scope and hard constraints

- Work only for `https://kitty-kats.net/`.
- Do not add, depend on, or reference unrelated third-party sites, tools, dashboards, storage buckets or data sources.
- No admin, ACP, server-side or database access is available. Do not claim to fix the server-side search index.
- Respect Cloudflare and rate limits; never attempt to bypass challenges. Back off and stop on a challenge.
- Read-only public pages only. Do not crawl Members Only or login-protected sections, and do not index post bodies, avatars or images.
- Keep the project simple; avoid unnecessary dependencies and features. The userscript itself has no runtime dependencies.
- Keep all repository documentation, code comments and UI strings in English.

## Required behavior

- Index window: 180 days by thread activity (`lastActivityAt`), relative to the current time.
- Coverage: the 51 public forums from the public forum index via `PUBLIC_FORUMS`.
- Opt-in post full-text search: public post text only (no images, attachments, avatars or signatures), public forums, 180-day window, enabled by manual toggle or `localStorage['kk_title_search.postSearchEnabled']` (default off). Post index chunks are loaded lazily per selected forum from `POST_INDEX_BASE_URL` (override `localStorage['kk_title_search.postIndexBase']`) into the separate IndexedDB `kk_post_search`, validated against allowlist/window/limits, and cached per chunk. Title search remains independent and always available. "The Twilight Zone" (forum id 300, Members Only) and any forum not on the allowlist are excluded everywhere. Unknown/login-only forums are never indexed.
- Thread metadata only for the title index: `id`, `slug`, `title`, `prefix`, `author`, `startedAt`, `lastActivityAt`, `forumId`, `forumLabel`. URLs are derived and validated. Post content is stored only in the opt-in post index with public text, post id and timestamp.
- Older threads: leave native board results visible and usable; do not remove, hide or reorder them.
- UI: local results are injected directly into the normal search page as a native-looking `section.block`, below the search form and above native result blocks. No modal or overlay. The block header contains a manual sort toggle (`Newest` default, `Relevance` alternative) with `aria-pressed`, plus a forum filter dropdown (`All forums` default plus the 51 public forums). Choices are stored in `localStorage['kk_title_search.sortMode']` and `localStorage['kk_title_search.forumFilter']` and survive AJAX DOM replacement and reloads. Invalid/unavailable storage falls back to `Newest` / `all`. The forum filter stays usable when the selected forum has no matches and the empty state names that forum.
- Search form integration must work both for URL queries (`/search/?q=...`) and for native form submissions. XenForo can answer a form submission with a no-results message while leaving the URL at `/search/` without a `q` parameter; local results must still appear. The `/search/search?keywords=...` fallback URL is supported as well.
- Browsers: Chrome and Firefox via Tampermonkey/Violentmonkey. Standard web APIs only; no Chrome-only APIs.
- Userscript metadata must stay at the current release version (`1.1.2`), with `@match https://kitty-kats.net/*`, `@run-at document-idle`, `@noframes`, `@grant none` and `@downloadURL`/`@updateURL` pointing to the raw `main` userscript.
- Regression case: search `stefani undercover angel` must find thread `2938029` with URL:
  `https://kitty-kats.net/threads/stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026.2938029/`

## Search semantics

- Case-insensitive, accent-insensitive normalization; hyphens and punctuation become separators; apostrophes are removed.
- All non-stopword query tokens must match (AND).
- Stop words `and`, `und`, `with`, `mit` are ignored in titles and queries.
- `forumFilter` restricts matches to one allowlisted public forum id or `all` (default), applied before sorting.
- Default sort mode is `Newest`: matching threads ordered by `lastActivityAt` descending, then relevance comparison as tie-breaker, then thread id.
- `Relevance` mode compares strictly in this hierarchy: exact normalized title, full phrase, ordered non-phrase tokens, token proximity, matching first token, then `lastActivityAt` descending and thread id. Criteria are compared hierarchically, not as additive scores.
- No site-specific legacy tracker tokens or filters. Only the rules in this document apply.
- Only threads inside the 180-day window and allowlisted public forums are returned.

## Data sources and sync

- **Shared index:** static JSON or gzip over HTTPS with CORS. The default `SHARED_INDEX_URL` points to `https://kitty-kats-title-index.pages.dev/kk-title-index.json.gz` (Cloudflare Pages). URL comes from `localStorage['kk_title_search.sharedIndexUrl']` or the `SHARED_INDEX_URL` constant, in that order; HTTPS is mandatory. Import on first run or after 6 hours, merge by id (newer local record wins), prune expired records. Failures keep local data and set a 15-minute retry backoff. See `docs/index-format.md`.
- **New posts:** same-origin `/whats-new/posts/` on search page load when older than 15 minutes. At most 5 pages, 750 ms between pages, stops at the 180-day boundary, on an empty/challenge page or when no next link exists. Only allowlisted public forums inside the window are stored. Challenges and HTTP 403/429/503 set a 60-minute backoff; other failures set a 15-minute backoff.
- **Public forum pages:** when no shared index was imported (disabled, unreachable or invalid), scan the first page of each of the 51 allowlisted forums via `/forums/<id>/`, at most once per 24 hours, sequential with a 300 ms pause. Store only threads inside the 180-day window; use the forum id from the allowlist as `defaultForum`. Report progress via `onProgress` and let the page re-render. A challenge sets a 60-minute backoff; other failures set a 30-minute backoff and stop the scan. Skip this scan whenever the shared index is `fresh` or `imported`. Do not turn it into an unlimited multi-page crawl in the browser.
- All sources run only on kitty-kats.net search pages, after local results have been rendered. Page load handles a URL `q`; on `/search/` without a usable `q`, a capture-phase submit listener on `form[action*="/search/search"]` runs the same pipeline with the entered `keywords` value (deferred with `setTimeout(..., 0)`).
- Performance: post tokenization is cached per post object; asynchronous post searches time-slice and cancel stale runs so UI interactions stay responsive. The mutation observer watches only `.p-body-pageContent` and its parent (direct children), not the whole body.
- Back-navigation: local result clicks store href/list URL/scroll position in `sessionStorage['kk_title_search.returnState']`; on return to the same search page `history.scrollRestoration` is set to `manual` and the linked result is scrolled into view after title/post rendering.
- RSS post refresh: `tools/update-posts-rss.mjs` reads the two global public RSS feeds, extracts only the newest post text per thread (no quotes, signatures, images or Members Only), keeps HTML-crawled posts and replaces only the previous RSS post for that thread. RSS posts use deterministic `rss-<threadId>-<hash>` ids and a `/latest` fallback URL.
- No tracking, telemetry or upload of local data. Shared index requests use `credentials: 'omit'`.

## Architecture

- `kitty-kats-title-search.user.js` is a single self-contained IIFE and the single source of truth. Do not add a bundler or runtime dependencies.
- In Node (tests and tools) the IIFE exposes its API as `globalThis.__KK_TITLE_SEARCH__` and does not touch the DOM. In the browser it boots only on a matching search page.
- IndexedDB database `kk_title_search`, version 1: store `threads` (keyPath `id`, index `lastActivityAt`) and store `meta` (keyPath `key`).
- Avoid awaiting non-IndexedDB work between requests in an active IndexedDB transaction; read in one transaction, then write in a fresh transaction.
- UI rendering uses DOM APIs and `textContent`, never `innerHTML` with index data.

## Shared index rules

- Static JSON, preferably gzip-compressed, served over HTTPS with CORS.
- Minimal fields only; no secrets, tokens, post content or images.
- 180-day window across allowed public forums only.
- `tools/crawl-index.mjs` is the maintainer RSS crawler. It reads global and per-forum public RSS feeds sequentially with a delay, ignores `<content:encoded>`, merges an existing `exports/crawl.json` preserving earlier start dates and prefixes, stops early on a Cloudflare block keeping partial results, and never crawls login-only sections. `--global-only` refreshes from the two global feeds for frequent incremental updates.
- `tools/crawl-html.mjs` is the maintainer HTML backfill crawler. It walks the public forum thread lists page by page until the 180-day cutoff, merges checkpoints into `exports/crawl.json`, stops on a Cloudflare block, and optionally fetches through a SOCKS5 proxy via `tools/socks_fetch.py` (`--socks5-file`, `--proxy` or `KK_SOCKS5_PROXY`). It never crawls login-only sections or post bodies.
- `tools/build-index.mjs` is the only builder. It performs no network access, rejects/ignores non-allowlisted forums, bounds the window, deduplicates by id, strips unknown fields and optionally writes gzip.
- Do not commit changing index snapshots, generated exports, secrets or local helper files to `main`. The generated snapshot is published only to the Cloudflare Pages project `kitty-kats-title-index` for the default Pages URL.

## Development workflow

- Tests: Node.js ESM, `node --test`, `jsdom` and `fake-indexeddb`. Keep tests Windows-compatible (`npm test` uses `node --test` without shell globs).
- Commands:

  ```powershell
  npm install
  npm test
  node --check kitty-kats-title-search.user.js
  ```

- Add fixtures for kitty-kats.net pages only, with real XenForo 2 markup and no images or post bodies. Do not add fixtures for unrelated sites.
- Update README, AGENTS and `docs/index-format.md` whenever behavior, configuration or format changes.

## Repository layout

- `kitty-kats-title-search.user.js` – userscript
- `tests/` – Node tests, helpers and HTML fixtures
- `tools/crawl-index.mjs` – maintainer RSS crawler for the public crawl export
- `tools/crawl-html.mjs` – maintainer HTML 180-day backfill crawler
- `tools/socks_fetch.py` – optional SOCKS5 fetch helper for the HTML crawler
- `tools/crawl-posts.mjs` – resumable public post crawler for the opt-in post index
- `tools/update-posts-rss.mjs` – updates newest public post texts from the global RSS feeds (text only)
- `tools/build-post-index.mjs` – post chunk builder with per-forum thread-batch splitting
- `tools/deploy-pages.sh` – Cloudflare Pages deploy helper using environment credentials
- `tools/build-index.mjs` – shared-index build/export CLI
- `docs/index-format.md` – shared index schema and hosting notes
- `docs/fulltext-search.md` – preparation plan for opt-in post full-text search; post content remains forbidden until the administration explicitly approves it
- `package.json`, `package-lock.json` – npm scripts and dev dependencies
- `README.md`, `AGENTS.md`, `LICENSE`

## Release checklist

- [ ] `npm test` passes, including the Stefani regression test.
- [ ] `node --check kitty-kats-title-search.user.js` succeeds.
- [ ] No unrelated third-party references or legacy tracker tokens remain in code, tests, docs or config.
- [ ] Version and `@downloadURL`/`@updateURL` match the release.
- [ ] README and docs match behavior.
- [ ] No secrets, tokens, personal data or generated index files are tracked.
- [ ] Manual check in Chrome and Firefox with Tampermonkey/Violentmonkey is done by a maintainer.

## Documentation language

Repository documentation and code comments are English. Conversation with the project owner may be German.

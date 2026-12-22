# Kitty-Kats Title Search

A small, dependency-free userscript that restores title search for recent threads on [kitty-kats.net](https://kitty-kats.net/).

The board's built-in search still finds older threads, but its server-side index stopped covering newly created threads. This project does not try to repair that index. Instead, the userscript keeps a local 180-day title index in the browser and adds matching recent threads directly to the normal forum search page.

## Features

- Local IndexedDB title index (`kk_title_search`) with a 180-day activity window
- Title normalization plus token, phrase and recency ranking
- Manual sort toggle in the results header: `Newest` (default) or `Relevance` (strict title/phrase/proximity hierarchy); the choice is saved per browser
- Optional forum filter dropdown in the results header: `All forums` (default) or one of the 51 public forums; saved per browser
- Opt-in full-text post search (`Post text: Off/On`, default off) with lazy per-forum chunk loading, links to exact posts, separate IndexedDB and safe text excerpts
- Incremental post text refresh from the public global RSS feeds (`npm run update:posts-rss`)
- Performance: post tokenization is cached per post and post searches run time-sliced asynchronously with cancellation, so the page stays responsive
- Back-navigation: clicking a local result remembers the result and restores the scroll position on returning to the search page
- Native-looking local results block on search pages, without an overlay or modal
- Native board results stay visible and are never removed, hidden or reordered
- Shared static index over HTTPS with CORS, plain JSON or gzip, hosted on GitHub and configured by default
- Incremental updates from the forum's "New posts" page
- Bounded daily scan of the first page of every allowlisted public forum when no shared index is available
- Works with the native search form too, including XenForo's no-results response that leaves the URL unchanged
- Maintainer crawler (`tools/crawl-index.mjs`) that collects public thread metadata from the forum's RSS feeds
- Works in Chrome and Firefox through Tampermonkey or Violentmonkey
- No tracking, telemetry, analytics or upload of local data

## Scope

- `kitty-kats.net` only
- Public subforums only: 51 forums from the public forum index are allowlisted
- Members Only areas (including "The Twilight Zone", forum id 300) and any forum not on the allowlist are never indexed
- Thread titles and public thread metadata only (`id`, `slug`, `title`, `prefix`, `author`, timestamps, forum id/label); no post bodies, avatars or images
- No unrelated third-party services, dashboards, storage buckets or integrations

### Example

![Mockup of the local title matches block on the search page](docs/search-mockup.png)

Searching for `stefani undercover angel` finds thread `2938029`:

https://kitty-kats.net/threads/stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026.2938029/

Indexed title: `Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)` with prefix `MPL Studios`.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in Chrome or Firefox.
2. Open the raw userscript URL and confirm installation:

   https://raw.githubusercontent.com/Powerbock/kitty-kats-search/main/kitty-kats-title-search.user.js

3. Open a normal search on kitty-kats.net and enter a query, for example `stefani undercover angel`. The shared index is loaded automatically on the first search page. You can also prefill the search form with `https://kitty-kats.net/search/?q=stefani+undercover+angel`, but XenForo only shows its native results after submitting the form.

The userscript declares `@match https://kitty-kats.net/*`, `@run-at document-idle`, `@noframes` and `@grant none`. It uses standard browser APIs only (`fetch`, IndexedDB, `DOMParser`, `DecompressionStream`, `Intl`), so no userscript manager privileges are required.

## How it works

```text
[Home server crawler] -- RSS feeds + build-index.mjs -> 180-day public index
          |
          v
[static shared index: HTTPS + CORS]  (Cloudflare Pages; URL configurable)
          |
          v
[userscript in Chrome/Firefox] -- imports and merges into IndexedDB
          |
          v
[/search/?q=...] -- local results injected above native board results
```

The script activates on search pages (`/search/`, `/search/<id>/` or `/search/search`) either when the URL already contains a usable `q` parameter or when the native search form is submitted. When the form is submitted, the local index is searched with the entered keywords even if XenForo answers with "No results found." while leaving the URL at `/search/`.

On an active search the userscript:

1. Searches the local IndexedDB index immediately and injects a native-looking `section.block` below the search form and above any native result blocks. Native results are left untouched.
2. If a shared index URL is configured and the last successful import is older than 6 hours, fetches it with CORS, validates its format, forum allowlist and window, then merges it into IndexedDB. Newer local records are kept, and records older than 180 days are pruned.
3. If "New posts" was not checked in the last 15 minutes, reads `/whats-new/posts/` with same-origin credentials, keeps only allowlisted public forums and threads inside the window, and merges them into IndexedDB. It follows at most 5 pages with a short delay between pages and stops at the 180-day boundary.
4. If no shared index was imported (not configured, unreachable or invalid), scans the first page of each of the 51 allowlisted public forums via `/forums/<id>/`, at most once per 24 hours. Requests are sequential with a 300 ms pause; only threads inside the 180-day window are stored. The status line shows scan progress and the local results refresh as pages arrive. A Cloudflare challenge stops the scan and sets a 60-minute backoff; other failures use a 30-minute backoff. When the shared index is fresh, this scan is skipped.

If a request fails, is blocked by Cloudflare, or the shared index is unreachable, saved local results remain visible and the block shows a short status note. The script backs off instead of retrying in a loop. It never attempts to bypass Cloudflare challenges.

On other kitty-kats.net pages the script does nothing.

## Search behavior

- Normalization: Unicode NFKD, accents removed, lowercase, apostrophes removed, other punctuation and hyphens converted to spaces
- All non-stopword query tokens must match (AND)
- Stop words ignored in both titles and queries: `and`, `und`, `with`, `mit`
- Default sort order: `Newest` (`lastActivityAt` descending, relevance as tie-breaker)
- `Relevance` mode: strict hierarchy of exact normalized title, full phrase match, tokens in query order, token proximity, first-token match, then recent thread activity
- Sort toggle in the results header, persisted in `localStorage['kk_title_search.sortMode']`
- Forum filter in the results header, persisted in `localStorage['kk_title_search.forumFilter']`; stays available on zero-match states for the chosen forum
- Results are restricted to threads whose last activity is inside the 180-day window and whose forum is allowlisted
- Up to 100 local matches are shown per search page, with a note when more matches exist

## Shared index

The shared index is a static, read-only JSON file (optionally gzip-compressed) containing thread metadata for the last 180 days across all allowlisted public forums. It is served over HTTPS with CORS, for example with this response header:

```http
Access-Control-Allow-Origin: *
```

The userscript loads this default snapshot on the first search page:

https://kitty-kats-title-index.pages.dev/kk-title-index.json.gz

The snapshot is published by direct upload to the public Cloudflare Pages project `kitty-kats-title-index` and is never committed to the repository.

### Configuring the URL

There are two ways to configure the URL:

1. **Per browser:** store an HTTPS URL in `localStorage` for the kitty-kats.net origin:

   ```js
   localStorage.setItem(
     'kk_title_search.sharedIndexUrl',
     'https://index.example.org/kk-title-index.json.gz',
   );
   ```

   Remove the override with `localStorage.removeItem('kk_title_search.sharedIndexUrl')`. Only HTTPS URLs are accepted. A plain `http://` URL is ignored.

2. **Default in the userscript:** `SHARED_INDEX_URL` near the top of `kitty-kats-title-search.user.js` points to the Cloudflare Pages snapshot above. A `localStorage` override takes precedence.

Plain `.json` and gzip-compressed files are supported. Gzip is detected by its magic bytes, not by the file extension, so a host that serves `.json.gz` with `Content-Encoding: gzip` also works. Index payloads are bounded in size before reading and after decompression (10 MiB compressed, 50 MiB decoded).

The exact format, field list, validation rules and an example are in [docs/index-format.md](docs/index-format.md). Full-text search inside posts is not enabled; the preparation plan and the open permission question are documented in [docs/fulltext-search.md](docs/fulltext-search.md).

### Building an index snapshot

The first full 180-day index comes from the public forum thread lists via the HTML backfill crawler. It walks `/forums/<slug>.<id>/page-N` down to the 180-day activity cutoff, stores only thread metadata and checkpoints into `exports/crawl.json` while running:

```powershell
npm run crawl:html
# optional, when the direct connection is blocked:
node tools/crawl-html.mjs --socks5-file socks5.txt --python python3
```

The optional SOCKS5 helper `tools/socks_fetch.py` needs `python3 -m pip install "httpx[socks]"`. The `--socks5-file` format is three lines: `host:port`, username, password. Credentials are read from the file/environment, never written to the export. Requests are sequential with a 1 second delay (`--delay-ms`) and stop on a Cloudflare block while keeping partial results.

Frequent incremental updates then use only the two global RSS feeds (`--global-only`), which is lightweight and works directly:

```powershell
node tools/crawl-index.mjs --global-only --output exports/crawl.json
```

After either crawl, build the minimal gzip index:

```powershell
node tools/build-index.mjs `
  --input exports/crawl.json `
  --output exports/kk-title-index.json `
  --gzip `
  --now 2026-12-16T12:00:00Z
```

`npm run update:rss` runs the global RSS refresh and the build in one step. Merging preserves the earlier `startedAt` and non-empty `prefix` metadata from the HTML backfill when an RSS record updates a thread. Both crawlers ignore `<content:encoded>` post bodies and never crawl login-only sections.

To publish the generated `.json.gz` snapshot to Cloudflare Pages, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment and run the deploy helper (Linux/macOS/bash). It stages the snapshot with the required `_headers` file and uploads it via Wrangler:

```bash
npm run deploy:pages
```

Create the Pages project once beforehand with `npx wrangler pages project create kitty-kats-title-index --production-branch main` if it does not exist. Never commit `exports/`, staging directories or the snapshot.

For periodic incremental updates, schedule `npm run update:rss` followed by `npm run deploy:pages` (for example hourly via cron or a systemd timer), keeping the API token in a restricted local file outside the repository.

`build-index.mjs` options:

- `--input` accepts a raw JSON array or an object with a `threads` array.
- Each input thread uses the canonical fields `id`, `slug`, `title`, optional `prefix` and `author`, `startedAt`, `lastActivityAt` (epoch milliseconds) and `forumId`.
- Unknown forums, Members Only forums, malformed rows and threads outside the 180-day window are dropped.
- Duplicate thread ids keep the record with the newest `lastActivityAt`.
- Only the minimal public fields are written. Extra input fields such as post bodies, image URLs or tokens never reach the output.
- `--gzip` additionally writes `<output>.gz` with maximum compression. The tool performs no network access and writes nothing to git-tracked paths by default (`exports/` is ignored).
- `--now` makes builds reproducible for tests and release checks.

Upload the generated file to your static host and configure the URL as described above. Do not commit generated index files.

## Privacy

- No analytics, tracking or telemetry.
- No user data is uploaded.
- The shared index request is a plain `GET` with credentials omitted (`credentials: 'omit'`, `mode: 'cors'`).
- "New posts" and public forum page requests use the existing browser session (`credentials: 'same-origin'`) because the pages are on kitty-kats.net; only allowlisted public forum metadata is stored.
- Local data stays in the browser's IndexedDB database `kk_title_search`.
- The shared index URL override is stored only in the site's `localStorage`.

## Limitations

- Only thread titles and public metadata, not post bodies, replies, avatars or images.
- Only public allowlisted forums; Members Only and login-protected sections are skipped.
- Only threads active in the last 180 days are indexed locally; older threads rely on the native board search.
- Without a configured shared index, the local index contains what "New posts" has seen, the first page of every allowlisted public forum (refreshed at most daily) and whatever was already stored. Deep 180-day coverage of busy forums still needs the shared index; there is no unlimited crawl of all subforum pages in the browser.
- The board's server-side search index is not modified.
- Cloudflare rate limits apply; the script backs off and never bypasses challenges.
- Not affiliated with or endorsed by kitty-kats.net staff.

## Opt-in full-text post search

The board administration approved indexing public post text for the opt-in full-text search. It is off by default and can be enabled with the "Post text" toggle in the local results header (or `localStorage['kk_title_search.postSearchEnabled'] = '1'`). Only public forum posts within the 180-day window are included; images, attachments, avatars, signatures, quotes and private/login-only areas are not indexed. The title index remains independent and always available as a fallback.

Post index chunks are published alongside the title index under `https://kitty-kats-title-index.pages.dev/` (manifest `kk-post-manifest.json`, chunks `kk-post-index-<forumId>*.json.gz`). The initial post index covers public threads crawled so far (about 6.8k threads / 300k posts across 42 forums); the remaining threads are being added in later crawl rounds while Cloudflare rate limits allow. Chunks are loaded lazily for the selected forum and cached in the separate `kk_post_search` IndexedDB. Large forums are split into thread-batch chunks below 40 MB JSON. See [docs/fulltext-search.md](docs/fulltext-search.md) for the crawler/builder commands and format details.

## Development

Requirements: Node.js 20 or newer (tested on Node.js 26) and npm on Windows 11 or any other OS.

```powershell
npm install
npm test
node --check kitty-kats-title-search.user.js
```

`npm test` runs the test suite with Node's built-in test runner, `jsdom` and `fake-indexeddb`. `npm run check` runs the syntax check. There is no build step for the userscript: `kitty-kats-title-search.user.js` is the single source of truth. When imported from Node (tests and tools) it exposes its pure functions and factories on `globalThis.__KK_TITLE_SEARCH__` instead of booting the browser page integration.

### Repository layout

```text
kitty-kats-title-search.user.js   userscript (single file, no runtime dependencies)
tests/                            Node tests, HTML fixtures and helpers
tools/crawl-html.mjs              maintainer HTML 180-day backfill crawler
tools/crawl-index.mjs             maintainer RSS crawler and global incremental refresh
tools/socks_fetch.py              optional SOCKS5 fetch helper for the HTML crawler
tools/deploy-pages.sh             Cloudflare Pages deploy helper (env credentials)
tools/update-posts-rss.mjs         RSS refresh for newest public post texts
tools/build-index.mjs             maintainer tool for minimal public index snapshots
docs/index-format.md              shared index schema, validation and hosting notes
docs/fulltext-search.md           preparation plan for opt-in post full-text search (needs approval)
package.json                      npm scripts and dev dependencies
README.md
AGENTS.md
LICENSE
```

### Test coverage

- XenForo thread-list, "New posts" and RSS parsing using kitty-kats.net fixtures
- Private forum exclusion and Cloudflare challenge detection
- RSS and HTML crawlers: URL coverage, pagination/cutoff, merge metadata preservation, challenge stop and CLI export
- Normalization, AND search, stop words, phrase/recency ranking and the 180-day window
- Mandatory regression: `stefani undercover angel` finds thread `2938029` with the exact canonical URL
- IndexedDB schema, upserts, pruning, shared index validation, JSON/gzip decoding, TTL and fallback
- Incremental "New posts" paging, throttling, backoff and cutoff handling
- Public forum first-page scan: allowlist, window filtering, throttling, progress and challenge backoff
- Sort toggle (`Newest` default / `Relevance`), forum filter, persistent storage and strict relevance ranking
- Native search form submission on `/search/` without a `q` URL, plus the `/search/search?keywords=...` fallback page
- DOM injection below the search form and above native results, native results left intact, no overlay, XSS-safe rendering, empty/zero-result states
- End-to-end search page flow with a gzipped shared index and unavailable-network fallback
- Build tool filtering, field minimization, gzip output, determinism and CLI validation

### Live testing

1. Install the userscript in Tampermonkey or Violentmonkey in Chrome and Firefox.
2. Open a search on kitty-kats.net and inspect the local results block above or below the search form.
3. Open DevTools -> Application -> IndexedDB -> `kk_title_search` to inspect `threads` and `meta`.
4. Use DevTools -> Network to check `/whats-new/posts/`, the shared index URL and CORS behavior.
5. Use DevTools -> Console to check for warnings prefixed with `[Kitty-Kats Title Search]`.

Manual live testing in both browsers is still required before a release because automated tests run against fixtures and a simulated DOM.

## License

MIT — see [LICENSE](LICENSE).

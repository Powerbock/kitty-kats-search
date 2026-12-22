# Full-text post search – preparation plan (not implemented)

Status: **approved by the board administration and implemented (opt-in)**. The post search remains disabled by default; the title-only index works as fallback. The current project rules in `AGENTS.md` allow
thread titles and public metadata only. Post content must not be crawled,
stored or indexed until the forum administration has explicitly approved it.
The request for approval is with the board administration.

Single-subforum filtering for the title index is already implemented in the
userscript (version 1.0.6): every indexed thread has a `forumId`, and the
results header offers a forum dropdown covering all 51 public forums.

## Goal after approval

Find a word or sentence inside public posts in the 180-day window, optionally
restricted to one public subforum and/or one thread, for example to support
moderating duties.

## Hard constraints (unchanged unless the administration explicitly allows more)

- `https://kitty-kats.net/` only; read-only public pages only.
- Public allowlisted forums only (the 51 entries in `PUBLIC_FORUMS`). Never
  Members Only / "The Twilight Zone" (forum 300), login-only sections, private
  messages or profiles.
- No images, attachments, avatars, embedded media or other binary content.
- Respect Cloudflare and rate limits; back off and stop on challenges.
- No tracking, telemetry, analytics or upload of local data.
- Keep the title-only index working as a fallback if post content is disabled,
  unavailable or exceeds browser storage quotas.

## Proposed data flow

```text
[Home server post crawler] -- public thread pages, text only, 180-day window
           |
           v
[chunked shared post index: per-forum gzip JSON + CORS]
           |
           v
[opt-in userscript import into IndexedDB store "posts"]
           |
           v
[/search/] -- title matches + post matches with links to the exact post
```

## Proposed format (separate from the title index)

Keep the existing `kk-title-index` untouched and add a separate, opt-in
post-content snapshot to avoid bloating the title index:

```json
{
  "format": "kk-post-index",
  "version": 1,
  "generatedAt": "2026-12-20T18:00:00.000Z",
  "windowDays": 180,
  "forumId": 15,
  "threads": {
    "2938029": {
      "posts": [
        {
          "id": "19174016",
          "postedAt": 1797409409000,
          "text": "normalized plain text of the public post"
        }
      ]
    }
  }
}
```

- Files are split per forum (for example `kk-post-index-15.json.gz`) so the
  browser can import only the forums the user enables or searches.
- Only plain text needed for matching is stored; raw HTML, BBCode markup,
  quoted avatars/images, links and attachment metadata are stripped.
- The exact HTML post URL is derived from thread id and post id
  (`/threads/<slug>.<threadId>/post-<postId>`).
- Enforce strict limits per chunk (for example 10 MiB compressed / 50 MiB
  decoded) and validate accepted fields through a dedicated validator.

## Proposed UI

- New manual mode/toggle in the search page header: title search only (default)
  or title + post text. Off unless explicitly enabled after approval.
- Reuse the forum filter; add an optional "Search this thread only" scope when
  the user is on a thread or enters a thread id later.
- A separate native-looking "Local post matches" block below/above the title
  matches, showing a short safe excerpt (textContent only) and a link to the
  matching post. Native board results remain untouched.
- Sort options for post hits: Newest (default) and Relevance.
- Quota/error handling: if storage is insufficient or the post index is
  unavailable, keep title-only results and show a short status note.

## Crawler preparation

- Reuse the HTML crawler approach (`tools/crawl-html.mjs`) and optional SOCKS5
  `httpx` helper; walk public thread pages in the allowlist for threads active
  in the last 180 days.
- Extract only public post text from `.message` containers; ignore images,
  attachments, signatures and private/blocked content.
- Sequential fetching with a delay, checkpointing, resume support, a hard
  per-run budget and immediate stop on Cloudflare blocks/challenges.
- Measure the real size (threads, posts, compressed/decompressed bytes) before
  choosing between full per-forum chunks and smaller time-based partitions.
- Never commit generated post snapshots to git.

## Open questions to settle after the administration answers

1. Is post-content indexing approved at all, and for which public forums?
2. Are only thread starter posts sufficient, or all public posts in the
   180-day window?
3. May post text be stored locally in users' browsers over a longer period, or
   should it be loaded briefly / on demand?
4. What removal deadline applies if approval is withdrawn?

## Internal prototype status

Implemented, approved and released as an opt-in feature:

- `tools/crawl-posts.mjs` (public thread pages, text only, backwards page walk, checkpoint, optional SOCKS5) and `tools/build-post-index.mjs` (per-forum `kk-post-index-<id>.json.gz` + manifest)
- Parser/validator/search/import functions in the userscript and a separate `kk_post_search` IndexedDB
- Opt-in UI block "Local post matches" with forum filter, sort toggle, safe excerpt and link to the exact post (`/threads/<slug>.<id>/post-<postId>`)
- Internal test sample: 3 threads / 13 posts in forum chunks 15 and 27, deployed only as Cloudflare Pages preview branch `fulltext-test` (`https://fulltext-test.kitty-kats-title-index.pages.dev/`)
- Tests: all Node unit/runtime tests pass; live preview import tested in Node
- Future updates: `npm run update:posts-rss` refreshes the newest public post text per thread from the two global public RSS feeds (text only; quotes/signatures/images ignored; existing HTML posts kept; only previous RSS post replaced). Build and deploy as usual.
- The initial production post index covers ~6.8k threads / 300k posts across 42 forums (42 per-forum chunks, ~17 MB gzip total). Remaining threads are added incrementally as crawl rounds complete; title search always works independently.

Browser test activation (local only, via DevTools console):

```js
localStorage.setItem('kk_title_search.postSearchEnabled', '1');
localStorage.setItem('kk_title_search.postIndexBase', 'https://fulltext-test.kitty-kats-title-index.pages.dev/');
```

## Full crawl preparation (internal)

The feature branch contains a resumable full-crawl path over the current public thread list:

```bash
# thread list from the title-index crawl (generated separately, never committed)
node tools/crawl-posts.mjs \
  --input exports/threads-all.json \
  --output exports/posts-crawl.json \
  --delay-ms 1000 --max-pages-per-thread 200 --resume \
  --python /path/to/python-with-httpx

node tools/build-post-index.mjs --input exports/posts-crawl.json --output-dir exports/post-index
```

`--resume` skips threads already saved with posts in the output file, so an interrupted run can continue. The crawler checkpoints after every completed thread. Crawl output, post chunks and snapshots stay in ignored `exports/` and must not be committed or published before approval.

## Implementation checklist after approval

- [ ] Update `AGENTS.md` and docs with the approved scope.
- [ ] Add post-index validator, decompression limits and IndexedDB migration.
- [ ] Add opt-in UI toggle, forum/thread scope, excerpt rendering and tests.
- [ ] Build the post crawler with rate limits, checkpoint/resume and tests.
- [ ] Build/measure a chunked gzip snapshot and host it separately.
- [ ] Live-test in Chrome and Firefox; verify title-only fallback.

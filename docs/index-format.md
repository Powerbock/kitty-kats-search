# Shared index format

The shared index is a static, read-only JSON document served over HTTPS with CORS. It contains public thread metadata for the last 180 days across allowlisted public forums. It never contains post bodies, images, avatars, tokens or other secrets.

## Envelope

```json
{
  "format": "kk-title-index",
  "version": 1,
  "generatedAt": "2026-12-16T18:00:00.000Z",
  "windowDays": 180,
  "forums": {
    "15": "Picture (Thumbs) Posts & RAR-files"
  },
  "threads": [
    {
      "id": "2938029",
      "slug": "stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026",
      "title": "Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)",
      "prefix": "MPL Studios",
      "author": "Allin",
      "startedAt": 1797409409000,
      "lastActivityAt": 1797409409000,
      "forumId": 15
    }
  ]
}
```

## Top-level fields

| Field | Type | Rules |
| --- | --- | --- |
| `format` | string | Must be `kk-title-index` |
| `version` | number | Must be `1` |
| `generatedAt` | string | ISO date parseable by `Date.parse` |
| `windowDays` | number | Must be `180` |
| `forums` | object | Map of forum id strings to labels; required, unknown extra keys are ignored |
| `threads` | array | Thread records described below |

Unknown extra top-level fields are ignored and never stored.

## Thread fields

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Positive decimal thread id without leading zeros, up to 15 digits |
| `slug` | string | yes | Thread URL slug; may be empty for numeric-only URLs; no whitespace, `/`, `?`, `#` or `\` |
| `title` | string | yes | Non-empty thread title, max 600 characters after whitespace collapsing |
| `prefix` | string | no | Thread prefix label, max 200 characters |
| `author` | string | no | Thread starter username, max 200 characters |
| `startedAt` | number | yes | Thread start time in epoch milliseconds |
| `lastActivityAt` | number | yes | Last thread activity in epoch milliseconds; drives the 180-day window |
| `forumId` | number | yes | Must be an allowlisted public forum id |

`forumLabel` is not stored in the shared file. The userscript derives it from its own public forum allowlist. If `startedAt` is missing or invalid in a raw input, the build tool falls back to `lastActivityAt`. If `startedAt` is later than `lastActivityAt`, it is clamped to `lastActivityAt`.

## Validation and import behavior

- The userscript accepts only `https://` URLs and requires CORS on the response. The request uses `GET`, `mode: 'cors'`, `credentials: 'omit'` and `cache: 'no-store'`.
- A wrong format, version, window or missing forum/thread list is rejected as a whole; existing local data is kept.
- Individual invalid records, records from non-allowlisted forums and records with `lastActivityAt` older than the local 180-day cutoff are skipped.
- Duplicate thread ids keep the record with the newest `lastActivityAt`.
- Imported records are merged into IndexedDB by thread id. An existing local record with newer activity is kept.
- After import, records older than the cutoff are pruned.
- A successful import is cached for 6 hours per URL. A failed request is retried after at most 15 minutes, not on every search.
- Both `.json` and gzip are supported. Gzip is detected by the `1f 8b` magic bytes. The compressed file must be at most 10 MiB; decompressed text must be at most 50 MiB. `DecompressionStream` is required for gzip files, which current Chrome and Firefox versions provide.
- If the index is unreachable, malformed or blocked, the userscript keeps showing saved local data and adds a short status note.

## HTTP hosting

The default snapshot is published to the public Cloudflare Pages project `kitty-kats-title-index` and served from:

`https://kitty-kats-title-index.pages.dev/kk-title-index.json.gz`

Cloudflare Pages sends `Access-Control-Allow-Origin: *` via the project `_headers` file. GitHub release assets do not send CORS headers and are not suitable. Any other static HTTPS host with CORS works. Required response header:

```http
Access-Control-Allow-Origin: *
```

Recommended:

- Serve the `.json.gz` file with `Content-Type: application/gzip` (or serve JSON with `Content-Encoding: gzip` after precompressing).
- Do not add authentication, cookies or query-string tokens; the userscript sends no credentials.
- Keep snapshots off `main`. Generate them with `tools/crawl-index.mjs` and `tools/build-index.mjs`, then publish the gzip file to the Cloudflare Pages project (or upload to another HTTPS host).

## Building a file

```powershell
node tools/build-index.mjs --input exports/crawl.json --output exports/kk-title-index.json --gzip
```

Input can be a JSON array of thread records or an object with a `threads` array. Extra fields are ignored, so a richer crawler export can be passed directly. The possible sources are `tools/crawl-html.mjs` for the full 180-day backfill from forum thread lists and `tools/crawl-index.mjs` (including `--global-only`) for RSS refreshes; both write `exports/crawl.json`. The tool filters by the built-in public forum allowlist, the 180-day window and keeps the newest copy of each thread id, then writes compact JSON and optionally `<output>.gz`.

## Why some forums are absent

The allowlist contains the 51 forums visible in the public forum index. "The Twilight Zone" (forum id 300, Members Only) and any forum not on the allowlist are excluded at every layer: parser, shared-index validation, IndexedDB upsert, search and the build tool. Login-protected sections that do not appear in the public forum index are therefore excluded automatically.

# Kitty-Kats Title Search

A small, dependency-free userscript that restores title search for new threads on [kitty-kats.net](https://kitty-kats.net/).

> **Status:** early development. This repository currently contains the project documentation and scaffold. The userscript implementation will follow in this repository.

## The problem

The board's built-in search still finds older threads, but it stopped finding newly created threads around September 2026. The forum administrator is not reachable, so the server-side search index cannot be rebuilt.

## The solution

The userscript searches a local title index in the browser and adds the local matches directly to the normal forum search page (`/search/`).

- No admin access and no server-side change required
- No separate overlay: local results appear in a block above the board's native results
- Older threads remain searchable through the native board search
- Works in Chrome and Firefox with Tampermonkey or Violentmonkey

### Scope

- `kitty-kats.net` only
- 180 days (covers the period since the problem started in September 2026; currently back to ~19 June 2026)
- all public content subforums; Members Only/login-only areas are skipped
- thread titles and public thread metadata only; no post content or images
- no forum filter; no dashboard, gallery-dl, homelab or third-party integration

### Example

Searching for `stefani undercover angel` must find:

https://kitty-kats.net/threads/stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026.2938029/

Title in the index: `Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)`.

## How it works

```text
[Homeserver crawler] -- builds 180-day index of public subforums
          |
          v
[static shared index: HTTPS + CORS]  (optional; URL configurable)
          |
          v
[userscript in Chrome/Firefox] -- imports into IndexedDB
          |
          v
[/search/?q=...] -- local results injected above native results
```

New threads can be picked up from the forum's "New posts" page so the local index stays fresh between shared-index updates.

## Planned features

- local IndexedDB index
- title normalization and token/phrase search
- inline results on `/search/` without a modal overlay
- optional shared 180-day index
- incremental update for new threads
- no tracking, no telemetry

## Privacy

- No analytics or tracking.
- No user data is uploaded.
- The script only reads public forum pages and, if configured, a public static index file.
- Local data stays in the browser's IndexedDB.

## Limitations

- Only thread titles, not post bodies or replies.
- Only public content sections.
- Only the recent 180-day window is covered locally; older entries rely on the board search.
- The board's server-side search index cannot be repaired without admin access.
- Cloudflare rate limits apply; the script backs off and never bypasses challenges.
- Not affiliated with or endorsed by kitty-kats.net staff.

## Development

The project is designed to be edited and tested on Windows 11 with opencode Desktop and Chrome DevTools. The userscript will use standard web APIs (`fetch`, IndexedDB, `DOMParser`, `Intl`) and is intended to run in both Chrome and Firefox.

Once the userscript and `package.json` are added:

```bash
npm install
npm test
node --check kitty-kats-title-search.user.js
```

### Repository layout (planned)

```text
kitty-kats-title-search.user.js   userscript
tests/                            parser, search, IndexedDB and UI tests
tools/                            maintainer helpers (shared-index build/export)
docs/                             development notes and forum post draft
README.md
AGENTS.md
LICENSE
```

### Live testing

1. Install the userscript in Tampermonkey or Violentmonkey in Chrome/Firefox.
2. Open kitty-kats.net and use the normal search.
3. Inspect IndexedDB under DevTools -> Application -> IndexedDB -> `kk_title_search`.
4. Use DevTools -> Network for page fetches and Sources for breakpoints.

## Shared index (optional)

The shared index is a static, read-only JSON file (preferably gzip-compressed) containing thread metadata for the last 180 days across all public content subforums. It is served over HTTPS with CORS; the userscript checks for updates and imports it into IndexedDB.

The index URL will be configurable. Hosting is intentionally not part of the userscript itself.

## License

MIT — see [LICENSE](LICENSE).

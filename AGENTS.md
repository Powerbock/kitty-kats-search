# AGENTS.md – Kitty-Kats Title Search

## Purpose

This repository contains a public userscript that restores title search for new threads on kitty-kats.net. The board's native search index is stale and cannot be rebuilt because the administrator is unreachable. The userscript supplements the existing search page with local results.

## Scope and hard constraints

- Work only for `https://kitty-kats.net/`.
- Do not add, depend on, or reference viper.to, vipergirls, gallery-dl, the homelab dashboard, or videocms.
- Do not touch or depend on videocms data, buckets, tokens, or R2 configuration.
- No admin, ACP, server-side, or database access is available. Do not claim to fix the server-side search index.
- Respect Cloudflare and rate limits; never attempt to bypass challenges.
- Read-only public pages only. Do not crawl Members Only or login-protected sections, and do not index post bodies/images.
- Keep the project simple; avoid unnecessary dependencies and features.

## Required behavior

- Index window: 180 days by thread activity (currently from ~19 June 2026).
- Coverage: all public content subforums; exclude Members Only/login-only areas.
- Older threads: leave the native board results visible and usable; do not remove them.
- UI: local results are injected directly into the normal `/search/` page, without a modal overlay.
- Browsers: Chrome and Firefox via Tampermonkey/Violentmonkey.
- Use standard web APIs and, if possible, `@grant none`. Do not use Chrome-only APIs.
- Keep the code editable and testable on Windows 11 with opencode Desktop and Chrome DevTools.
- Regression case: search `stefani undercover angel` must find thread `2938029` with URL:
  `https://kitty-kats.net/threads/stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026.2938029/`

## Search semantics

- Case-insensitive, accent-insensitive normalization; hyphens/punctuation normalized.
- All query tokens must match (AND), with phrase/recency ranking similar to the original kksearch logic.
- Stop words `and`, `und`, `with`, `mit` are ignored.
- Remove all `viper` handling and viper-specific tokens.
- Only index thread title and public metadata (id, slug, title, prefix, author, timestamps, forum id/label, url).

## Shared index rules

- Static JSON, preferably gzip-compressed, served over HTTPS with CORS.
- Minimal fields; no secrets or personal data.
- 180-day window across all public content subforums.
- The userscript must work with a configurable index URL and fall back gracefully when it is unreachable.
- Do not commit changing index snapshots to git; host them separately.

## Development workflow

- Tests use Node.js ESM, `node --test`, jsdom and fake-indexeddb, matching the existing kksearch test style.
- Run:
  - `npm test`
  - `node --check kitty-kats-title-search.user.js`
- Add fixtures for kitty-kats pages only; do not add viper fixtures.
- Live-test in Chrome and Firefox with DevTools (Console, Network, Application/IndexedDB, Sources).
- Keep paths Windows-compatible; document any Windows-specific steps.

## Repository layout (planned)

- `kitty-kats-title-search.user.js` – userscript
- `tests/` – unit/runtime tests and HTML fixtures
- `tools/` – maintainer helpers for building/exporting the shared index
- `docs/` – development notes and forum post draft
- `README.md`, `AGENTS.md`, `LICENSE`

## Release checklist

- [ ] Tests pass and `node --check` succeeds.
- [ ] Regression test for the Stefani thread passes.
- [ ] No viper/videocms/homelab references remain.
- [ ] Version and `@downloadURL`/`@updateURL` updated.
- [ ] README and docs match behavior.
- [ ] No secrets, tokens, or personal data in the repo.
- [ ] Manual check in Chrome and Firefox.

## Documentation language

Repository documentation and code comments are English. Conversation with the project owner may be German.

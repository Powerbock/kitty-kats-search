# opencode Desktop – Kitty-Kats Title Search

## 1. Repository klonen (Windows PowerShell)

```powershell
git clone https://github.com/Powerbock/kitty-kats-search.git
cd kitty-kats-search
```

Alternative mit SSH (nur wenn auf Windows ein GitHub-SSH-Key eingerichtet ist):

```powershell
git clone git@github.com:Powerbock/kitty-kats-search.git
cd kitty-kats-search
```

## 2. Ordner in opencode Desktop öffnen

Öffne den Ordner `kitty-kats-search` in opencode Desktop und füge folgenden Prompt ein:

---

You are working in the repository `kitty-kats-search`. Read `README.md` and `AGENTS.md` first and follow them strictly.

Goal: Implement the complete public userscript for kitty-kats.net plus its tests and maintainer tools.

### Scope and constraints

- Only `kitty-kats.net`.
- Do not add, depend on, or reference viper.to, vipergirls, gallery-dl, the homelab dashboard, or videocms.
- Do not touch or depend on videocms data, buckets, tokens, or R2 configuration.
- Do not try to fix the server-side board search; build a client-side local title index.
- Index window: 180 days.
- Coverage: all public content subforums; skip Members Only/login-protected areas.
- Index thread titles and public metadata only; no post bodies or images.
- Integrate local results directly into the normal `/search/?q=...` page. Do not use a modal overlay. Keep the native board results visible for older threads.
- Support Chrome and Firefox via Tampermonkey/Violentmonkey. Use standard web APIs, avoid Chrome-only APIs, and prefer `@grant none`.
- Keep the userscript simple, dependency-free, and English-language in its UI/docs.

### Deliverables

1. `kitty-kats-title-search.user.js`
   - Userscript metadata:
     - `@name Kitty-Kats Title Search`
     - `@namespace https://github.com/Powerbock/kitty-kats-search`
     - `@version 1.0.0`
     - `@match https://kitty-kats.net/*`
     - `@run-at document-idle`
     - `@noframes`
     - `@grant none` if possible
     - `@downloadURL` / `@updateURL` pointing to
       `https://raw.githubusercontent.com/Powerbock/kitty-kats-search/main/kitty-kats-title-search.user.js`
   - IndexedDB storage (`kk_title_search`)
   - XenForo thread-list parser for public subforums
   - 180-day index window by thread activity
   - Title normalization and token/phrase search/ranking
   - Search page integration on `/search/?q=...`:
     - Read the query from the URL
     - Search the local index
     - Inject a native-looking results block above the board results
     - Do not remove or hide the native board results
     - No overlay/modal
   - Optional shared static 180-day index:
     - Configurable URL
     - HTTPS + CORS
     - Import into IndexedDB on first run/update
     - Graceful fallback when unavailable
   - Incremental update for new threads using the forum's "New posts" page
   - No tracking, no telemetry, no user data upload

2. Tests using Node.js ESM, `node --test`, `jsdom`, and `fake-indexeddb`
   - Parser fixtures for kitty-kats pages only
   - Normalization and search/ranking tests
   - IndexedDB/import/update tests
   - Search page injection tests
   - Mandatory regression test:
     - Query: `stefani undercover angel`
     - Must find thread `2938029`
     - URL: `https://kitty-kats.net/threads/stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026.2938029/`

3. Maintainer tools under `tools/`
   - Build/export the minimal public 180-day index
   - All public content subforums only
   - Minimal JSON fields, optional gzip, no secrets
   - Crawling itself may remain a separate homeserver tool

4. Project setup/docs
   - Add `package.json` with `npm test`
   - Update `README.md` / `AGENTS.md` if needed
   - Keep all documentation English

5. Verification
   - Run `npm test`
   - Run `node --check kitty-kats-title-search.user.js`
   - Ensure no viper/videocms/homelab references remain
   - Commit the result
   - Push to the current GitHub remote if credentials are available

### Important rules

- Do not modify or reference videocms or its R2 buckets.
- Do not add viper code or viper fixtures.
- Do not commit generated index files, secrets, SSH keys, or local helper files.
- If something is ambiguous, ask before inventing behavior.
- Keep the implementation simple and maintainable.

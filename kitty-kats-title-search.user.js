// ==UserScript==
// @name         Kitty-Kats Title Search
// @namespace    https://github.com/Powerbock/kitty-kats-search
// @version      1.1.2
// @description  Adds a local 180-day thread title index to kitty-kats.net search.
// @author       Powerbock
// @match        https://kitty-kats.net/*
// @run-at       document-idle
// @noframes
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/Powerbock/kitty-kats-search/main/kitty-kats-title-search.user.js
// @updateURL    https://raw.githubusercontent.com/Powerbock/kitty-kats-search/main/kitty-kats-title-search.user.js
// ==/UserScript==

(function kittyKatsTitleSearch() {
  'use strict';

  const SITE_ORIGIN = 'https://kitty-kats.net';
  const DB_NAME = 'kk_title_search';
  const DB_VERSION = 1;
  const WINDOW_DAYS = 180;
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Shared static index. Use an HTTPS URL that sends CORS headers.
  // A per-browser override can be stored in localStorage under
  // SHARED_INDEX_URL_STORAGE_KEY. The default file is published to the
  // public Cloudflare Pages project kitty-kats-title-index.
  const SHARED_INDEX_URL = 'https://kitty-kats-title-index.pages.dev/kk-title-index.json.gz';
  const SHARED_INDEX_URL_STORAGE_KEY = 'kk_title_search.sharedIndexUrl';
  const SORT_MODE_STORAGE_KEY = 'kk_title_search.sortMode';
  const FORUM_FILTER_STORAGE_KEY = 'kk_title_search.forumFilter';
  const POST_SEARCH_ENABLED_STORAGE_KEY = 'kk_title_search.postSearchEnabled';
  const POST_INDEX_BASE_STORAGE_KEY = 'kk_title_search.postIndexBase';
  const POST_INDEX_BASE_URL = 'https://kitty-kats-title-index.pages.dev/';
  const POST_DB_NAME = 'kk_post_search';
  const POST_DB_VERSION = 1;
  const POST_INDEX_FORMAT = 'kk-post-index';
  const POST_INDEX_VERSION = 1;
  const POST_MANIFEST_FORMAT = 'kk-post-manifest';
  const POST_MANIFEST_VERSION = 1;
  const POST_RESULTS_ID = 'kk-post-search-results';
  const POST_RESULTS_HEADING_ID = 'kk-post-search-heading';
  const POST_SEARCH_MAX_RESULTS = 100;
  const POST_MAX_TEXT_LENGTH = 50000;
  const POST_SEARCH_YIELD_MS = 10;
  const RETURN_STATE_KEY = 'kk_title_search.returnState';
  const RETURN_STATE_MAX_AGE_MS = 10 * 60 * 1000;
  const POST_TOKEN_CACHE = new WeakMap();
  const DEFAULT_FORUM_FILTER = 'all';
  const DEFAULT_SORT_MODE = 'newest';
  const SORT_MODES = Object.freeze({ NEWEST: 'newest', RELEVANCE: 'relevance' });
  const SHARED_INDEX_MAX_AGE_MS = 6 * 60 * 60 * 1000;
  const SHARED_INDEX_RETRY_MS = 15 * 60 * 1000;
  const SHARED_INDEX_MAX_BYTES = 10 * 1024 * 1024;
  const SHARED_INDEX_MAX_TEXT_LENGTH = 50 * 1024 * 1024;

  const NEW_POSTS_PATH = '/whats-new/posts/';
  const NEW_POSTS_MAX_AGE_MS = 15 * 60 * 1000;
  const NEW_POSTS_RETRY_MS = 15 * 60 * 1000;
  const NEW_POSTS_BACKOFF_MS = 60 * 60 * 1000;
  const NEW_POSTS_MAX_PAGES = 5;
  const NEW_POSTS_PAGE_DELAY_MS = 750;

  const FORUM_SCAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const FORUM_SCAN_RETRY_MS = 30 * 60 * 1000;
  const FORUM_SCAN_BACKOFF_MS = 60 * 60 * 1000;
  const FORUM_SCAN_PAGE_DELAY_MS = 300;
  const FORUM_SCAN_PROGRESS_EVERY = 5;

  const INDEX_FORMAT = 'kk-title-index';
  const INDEX_FORMAT_VERSION = 1;
  const STOP_WORDS = new Set(['and', 'und', 'with', 'mit']);
  const MAX_RESULTS = 100;

  const RESULTS_ID = 'kk-title-search-results';
  const RESULTS_HEADING_ID = 'kk-title-search-heading';
  const STYLE_ID = 'kk-title-search-style';
  const RESULTS_OBSERVERS = new WeakMap();

  const LAST_QUERY_STORAGE_KEY = 'kk_title_search.lastQuery';
  const LAST_QUERY_MAX_AGE_MS = 5 * 60 * 1000;

  const META_SHARED_IMPORT = 'sharedImport';
  const META_SHARED_RETRY = 'sharedImportRetry';
  const META_NEW_POSTS = 'newPostsSync';
  const META_FORUM_SCAN = 'forumScan';

  // Public subforums visible without login. The Members Only "The Twilight
  // Zone" forum (id 300) and any forum not listed here are never indexed.
  const PUBLIC_FORUMS = Object.freeze({
    269: 'Rules & Site News',
    54: 'Kitty-Kats *TOP*-Models (Pictures & Videos)',
    301: 'NonNude Models',
    228: 'Internet-Models General Forum',
    242: 'Webcam Girls',
    238: 'Model Discussion & Requests',
    15: 'Picture (Thumbs) Posts & RAR-files',
    297: 'ZIP/RAR Sets & Megathreads',
    222: 'HQ Fine-Art Videos',
    239: 'Fine Art Discussion & Requests',
    277: 'BIG BOOB Models in Lesbian & Hardcore Action',
    276: 'Solo BIG BOOB Girls',
    229: 'Mature Women',
    278: 'XXL Girls',
    292: 'Big Boob Girl Discussion & Requests',
    43: 'Hardcore Complete Picture Sets',
    226: 'Hardcore Scenes (HD/SD)',
    227: 'Full Hardcore Movies (DVD-Rips & ISO)',
    233: 'Asian Porn - Censored & uncensored',
    83: 'Vintage Porn',
    254: 'Pornographic Potpourri',
    256: 'Hardcore Discussion & Requests',
    235: 'Amateur Pictures',
    118: 'Amateur Movies',
    268: 'Amateur Webcam Girls',
    247: 'Amateurs Discussion & Requests',
    282: 'Bikini',
    214: 'Leather & Latex',
    283: 'Pantyhose',
    290: "Girl's Outfit Discussion & Request Section",
    6: 'Celebrity Pictures',
    249: 'Celebrity Film Clips/Scenes',
    250: 'Celebrities Discussion & Requests',
    258: 'Pregnant and Lactation',
    288: 'Hairy Girls',
    230: 'Flexi-Girls, Gymnasts & Muscle Girls',
    231: 'Body Modifications',
    232: 'Fucking Machines & Large Insertions',
    285: 'Tattoos, Piercing & Bodypainting',
    255: 'Fetish Discussion & Requests',
    287: 'Transsexual Pictures and Videos',
    291: 'Transsexual Discussion & Request',
    138: 'Adult Magazines',
    53: 'Anime, Hentai and Comics',
    180: 'Music',
    241: 'Music Videos, Live Shows, and Documentaries',
    185: 'Games',
    257: 'General Discussion & Entertainment Requests',
    264: 'Introductions',
    27: 'Technical problems, issues, help, tutorials etc.',
    259: 'Post Development',
  });

  const RESULTS_STYLE = [
    '.kk-title-search .kk-title-search__count { font-weight: normal; opacity: .75; }',
    '.kk-title-search .kk-title-search__controls { float: right; display: inline-flex; align-items: center; gap: 10px; font-size: .78em; font-weight: normal; opacity: .9; }',
    '.kk-title-search .kk-title-search__sort, .kk-title-search .kk-title-search__filter { display: inline-flex; align-items: center; gap: 4px; }',
    '.kk-title-search .kk-title-search__forum-filter { background: transparent; border: 1px solid rgba(128,128,128,.35); color: inherit; border-radius: 3px; padding: 1px 4px; font: inherit; max-width: 220px; }',
    '.kk-title-search .kk-title-search__sort-button { background: transparent; border: 1px solid rgba(128,128,128,.35); color: inherit; border-radius: 3px; padding: 1px 7px; font: inherit; cursor: pointer; opacity: .7; }',
    '.kk-title-search .kk-title-search__sort-button.is-active { opacity: 1; border-color: currentColor; font-weight: 600; }',
    '.kk-title-search .kk-title-search__status { padding: 9px 15px; border-bottom: 1px solid rgba(128,128,128,.25); font-size: .9em; opacity: .8; }',
    '.kk-title-search .kk-title-search__list { list-style: none; margin: 0; padding: 0; }',
    '.kk-title-search .kk-title-search__item { padding: 10px 15px; border-bottom: 1px solid rgba(128,128,128,.2); }',
    '.kk-title-search .kk-title-search__item:last-child { border-bottom: 0; }',
    '.kk-title-search .kk-title-search__title { font-size: 1.05em; font-weight: 600; }',
    '.kk-title-search .kk-title-search__prefix { margin-right: .4em; }',
    '.kk-title-search .kk-title-search__meta { margin-top: 3px; font-size: .85em; opacity: .75; }',
    '.kk-title-search .kk-title-search__empty, .kk-title-search .kk-title-search__note { padding: 10px 15px; font-size: .9em; opacity: .8; }',
    '.kk-post-search .kk-post-search__excerpt { margin-top: 5px; font-size: .9em; line-height: 1.45; opacity: .86; white-space: pre-wrap; }',
  ].join('\n');

  class PageFetchError extends Error {
    constructor(code, message) {
      super(message || code);
      this.name = 'PageFetchError';
      this.code = code;
    }
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function collapseWhitespace(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function normalizeText(value) {
    return String(value == null ? '' : value)
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/['\u2018\u2019`]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function tokenizeTitle(value) {
    const normalized = normalizeText(value);
    if (!normalized) {
      return [];
    }
    return normalized.split(' ').filter((token) => token && !STOP_WORDS.has(token));
  }

  function isValidSlug(slug) {
    if (slug === '') {
      return true;
    }
    if (slug.length > 200 || slug === '.' || slug === '..') {
      return false;
    }
    return !/[\s/?#\\]/.test(slug);
  }

  function parseThreadPath(pathname) {
    const match = /^\/threads\/(?:([^/]+)\.)?([1-9]\d{0,14})(?:\/|$)/.exec(String(pathname || ''));
    if (!match) {
      return null;
    }
    let slug = '';
    if (match[1]) {
      try {
        slug = decodeURIComponent(match[1]);
      } catch {
        return null;
      }
      if (!isValidSlug(slug)) {
        return null;
      }
    }
    return { id: match[2], slug };
  }

  function parseForumId(pathname) {
    const match = /^\/forums\/(?:[^/]+\.)?([1-9]\d{0,14})\/?$/.exec(String(pathname || ''));
    return match ? Number(match[1]) : null;
  }

  function parseThreadUrl(href, base = `${SITE_ORIGIN}/`) {
    let url;
    try {
      url = new URL(href, base);
    } catch {
      return null;
    }
    if (url.origin !== SITE_ORIGIN) {
      return null;
    }
    return parseThreadPath(url.pathname);
  }

  function buildThreadUrl(thread, origin = SITE_ORIGIN) {
    const id = String(thread && thread.id || '');
    const slug = thread && thread.slug ? encodeURIComponent(thread.slug) : '';
    if (!/^[1-9]\d{0,14}$/.test(id) || !isValidSlug(thread && thread.slug ? thread.slug : '')) {
      return '';
    }
    return slug
      ? `${origin}/threads/${slug}.${id}/`
      : `${origin}/threads/${id}/`;
  }

  function windowCutoff(now = Date.now(), windowDays = WINDOW_DAYS) {
    return Number(now) - windowDays * DAY_MS;
  }

  function isWithinWindow(thread, now = Date.now(), windowDays = WINDOW_DAYS) {
    return Boolean(thread) && Number.isFinite(thread.lastActivityAt) && thread.lastActivityAt >= windowCutoff(now, windowDays);
  }

  function normalizeThreadRecord(raw, { allowedForums = PUBLIC_FORUMS } = {}) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const id = String(raw.id == null ? '' : raw.id).trim();
    if (!/^[1-9]\d{0,14}$/.test(id)) {
      return null;
    }
    let slug = raw.slug == null ? '' : String(raw.slug).trim();
    if (!isValidSlug(slug)) {
      return null;
    }
    const title = collapseWhitespace(raw.title);
    if (!title || title.length > 600) {
      return null;
    }
    const lastActivityAt = Number(raw.lastActivityAt);
    if (!Number.isFinite(lastActivityAt) || lastActivityAt <= 0) {
      return null;
    }
    let startedAt = Number(raw.startedAt);
    if (!Number.isFinite(startedAt) || startedAt <= 0) {
      startedAt = lastActivityAt;
    }
    if (startedAt > lastActivityAt) {
      startedAt = lastActivityAt;
    }
    const forumId = Number(raw.forumId);
    if (!Number.isInteger(forumId) || !hasOwn(allowedForums, String(forumId))) {
      return null;
    }
    return {
      id,
      slug,
      title,
      prefix: collapseWhitespace(raw.prefix).slice(0, 200),
      author: collapseWhitespace(raw.author).slice(0, 200),
      startedAt,
      lastActivityAt,
      forumId,
      forumLabel: allowedForums[String(forumId)],
    };
  }

  function containsPhrase(haystack, needle) {
    if (!needle.length || needle.length > haystack.length) {
      return false;
    }
    for (let start = 0; start <= haystack.length - needle.length; start += 1) {
      let matches = true;
      for (let offset = 0; offset < needle.length; offset += 1) {
        if (haystack[start + offset] !== needle[offset]) {
          matches = false;
          break;
        }
      }
      if (matches) {
        return true;
      }
    }
    return false;
  }

  function containsOrderedTokens(haystack, needle) {
    let position = 0;
    for (const token of needle) {
      while (position < haystack.length && haystack[position] !== token) {
        position += 1;
      }
      if (position >= haystack.length) {
        return false;
      }
      position += 1;
    }
    return true;
  }

  function minimumTokenSpan(tokens, required) {
    const needed = new Set(required);
    const counts = new Map();
    let have = 0;
    let left = 0;
    let best = Infinity;
    for (let right = 0; right < tokens.length; right += 1) {
      const token = tokens[right];
      if (needed.has(token)) {
        const next = (counts.get(token) || 0) + 1;
        counts.set(token, next);
        if (next === 1) {
          have += 1;
        }
        while (have === needed.size) {
          best = Math.min(best, right - left + 1);
          const leftToken = tokens[left];
          if (needed.has(leftToken)) {
            const remaining = (counts.get(leftToken) || 0) - 1;
            counts.set(leftToken, remaining);
            if (remaining === 0) {
              have -= 1;
            }
          }
          left += 1;
        }
      }
    }
    return Number.isFinite(best) ? best : null;
  }

  function analyzeThreadMatch(thread, queryTokens) {
    if (!thread || !queryTokens.length) {
      return null;
    }
    const titleTokens = tokenizeTitle(thread.title);
    if (!titleTokens.length) {
      return null;
    }
    const required = [...new Set(queryTokens)];
    const titleTokenSet = new Set(titleTokens);
    if (!required.every((token) => titleTokenSet.has(token))) {
      return null;
    }

    const phrase = containsPhrase(titleTokens, queryTokens);
    const exactTitle = phrase && titleTokens.length === queryTokens.length;
    const ordered = !phrase && containsOrderedTokens(titleTokens, queryTokens);
    const span = minimumTokenSpan(titleTokens, required);
    const firstToken = titleTokens[0] === queryTokens[0];
    const normalizedSpan = span === null ? Number.MAX_SAFE_INTEGER : span;
    const score = (exactTitle ? 100000000 : 0)
      + (phrase ? 1000000 : 0)
      + (ordered ? 10000 : 0)
      + Math.max(0, 1000 - normalizedSpan) * 10
      + (firstToken ? 1 : 0);
    return {
      exactTitle,
      phrase,
      ordered,
      span: normalizedSpan,
      firstToken,
      score,
    };
  }

  function compareImportance(left, right) {
    if (left.match.exactTitle !== right.match.exactTitle) {
      return left.match.exactTitle ? -1 : 1;
    }
    if (left.match.phrase !== right.match.phrase) {
      return left.match.phrase ? -1 : 1;
    }
    if (left.match.ordered !== right.match.ordered) {
      return left.match.ordered ? -1 : 1;
    }
    if (left.match.span !== right.match.span) {
      return left.match.span - right.match.span;
    }
    if (left.match.firstToken !== right.match.firstToken) {
      return left.match.firstToken ? -1 : 1;
    }
    if (right.thread.lastActivityAt !== left.thread.lastActivityAt) {
      return right.thread.lastActivityAt - left.thread.lastActivityAt;
    }
    return String(right.thread.id).localeCompare(String(left.thread.id));
  }

  function normalizeSortMode(value) {
    return value === SORT_MODES.RELEVANCE || value === SORT_MODES.NEWEST
      ? value
      : DEFAULT_SORT_MODE;
  }

  function normalizeForumFilter(value, allowedForums = PUBLIC_FORUMS) {
    const candidate = String(value == null ? '' : value).trim();
    if (candidate && candidate !== DEFAULT_FORUM_FILTER && hasOwn(allowedForums, candidate)) {
      return candidate;
    }
    return DEFAULT_FORUM_FILTER;
  }

  function saveForumFilter(storage, forumFilter, allowedForums = PUBLIC_FORUMS) {
    if (!storage) {
      return;
    }
    try {
      storage.setItem(FORUM_FILTER_STORAGE_KEY, normalizeForumFilter(forumFilter, allowedForums));
    } catch {
      // Storage can be unavailable; the filter still works on the current page.
    }
  }

  function readForumFilter(storage, { fallback = DEFAULT_FORUM_FILTER, allowedForums = PUBLIC_FORUMS } = {}) {
    if (!storage) {
      return normalizeForumFilter(fallback, allowedForums);
    }
    try {
      return normalizeForumFilter(storage.getItem(FORUM_FILTER_STORAGE_KEY), allowedForums);
    } catch {
      return normalizeForumFilter(fallback, allowedForums);
    }
  }

  function searchThreads(threads, query, {
    now = Date.now(),
    windowDays = WINDOW_DAYS,
    allowedForums = PUBLIC_FORUMS,
    sortMode = DEFAULT_SORT_MODE,
    forumFilter = DEFAULT_FORUM_FILTER,
  } = {}) {
    const queryTokens = tokenizeTitle(query);
    if (!queryTokens.length || !Array.isArray(threads)) {
      return [];
    }
    const cutoff = windowCutoff(now, windowDays);
    const mode = normalizeSortMode(sortMode);
    const forum = normalizeForumFilter(forumFilter, allowedForums);
    const results = [];
    for (const thread of threads) {
      if (!thread || !Number.isFinite(thread.lastActivityAt) || thread.lastActivityAt < cutoff) {
        continue;
      }
      if (!hasOwn(allowedForums, String(thread.forumId))) {
        continue;
      }
      if (forum !== DEFAULT_FORUM_FILTER && String(thread.forumId) !== forum) {
        continue;
      }
      const match = analyzeThreadMatch(thread, queryTokens);
      if (!match) {
        continue;
      }
      results.push({ thread, match, score: match.score });
    }
    results.sort((left, right) => {
      if (mode === SORT_MODES.RELEVANCE) {
        return compareImportance(left, right);
      }
      if (right.thread.lastActivityAt !== left.thread.lastActivityAt) {
        return right.thread.lastActivityAt - left.thread.lastActivityAt;
      }
      return compareImportance(left, right);
    });
    return results;
  }

  function saveSortMode(storage, sortMode) {
    if (!storage) {
      return;
    }
    try {
      storage.setItem(SORT_MODE_STORAGE_KEY, normalizeSortMode(sortMode));
    } catch {
      // Storage can be unavailable; the toggle still works on the current page.
    }
  }

  function readSortMode(storage, fallback = DEFAULT_SORT_MODE) {
    if (!storage) {
      return normalizeSortMode(fallback);
    }
    try {
      const stored = storage.getItem(SORT_MODE_STORAGE_KEY);
      if (stored === SORT_MODES.NEWEST || stored === SORT_MODES.RELEVANCE) {
        return stored;
      }
    } catch {
      // Ignore unavailable storage.
    }
    return normalizeSortMode(fallback);
  }

  function detectChallenge(doc) {
    if (!doc) {
      return false;
    }
    const title = collapseWhitespace(doc.title);
    if (/^(just a moment|attention required|access denied|sorry, you have been blocked)/i.test(title)) {
      return true;
    }
    if (doc.querySelector('#challenge-form, #challenge-stage, #cf-chl-widget, #cf-please-wait')) {
      return true;
    }
    const bodyText = doc.body ? String(doc.body.textContent || '') : '';
    return /Sorry, you have been blocked/i.test(bodyText) && /Cloudflare Ray ID/i.test(bodyText);
  }

  function readTimeValue(element) {
    if (!element) {
      return null;
    }
    const dateTime = element.getAttribute('datetime');
    if (dateTime) {
      const parsed = Date.parse(dateTime);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    const unixSeconds = Number(element.getAttribute('data-time'));
    if (Number.isFinite(unixSeconds) && unixSeconds > 0) {
      return unixSeconds * 1000;
    }
    return null;
  }

  function parseThreadList(doc, { defaultForum = null, allowedForums = PUBLIC_FORUMS } = {}) {
    if (!doc || detectChallenge(doc)) {
      return [];
    }
    const parsed = new Map();
    const items = doc.querySelectorAll('.structItem--thread');
    for (const item of items) {
      const titleLink = item.querySelector('.structItem-title a.structItem-title')
        || item.querySelector('.structItem-title a[href*="/threads/"]')
        || item.querySelector('a.structItem-title[href*="/threads/"]');
      if (!titleLink) {
        continue;
      }
      const threadPath = parseThreadUrl(titleLink.getAttribute('href'));
      if (!threadPath) {
        continue;
      }
      const title = collapseWhitespace(titleLink.textContent);
      if (!title) {
        continue;
      }

      let forum = defaultForum;
      const forumLink = item.querySelector('.structItem-parts a[href*="/forums/"]');
      if (forumLink) {
        let forumUrl;
        try {
          forumUrl = new URL(forumLink.getAttribute('href'), `${SITE_ORIGIN}/`);
        } catch {
          forumUrl = null;
        }
        const forumId = forumUrl && forumUrl.origin === SITE_ORIGIN ? parseForumId(forumUrl.pathname) : null;
        if (!forumId) {
          continue;
        }
        forum = { id: forumId, label: collapseWhitespace(forumLink.textContent) };
      }
      if (!forum) {
        continue;
      }

      const prefixNode = item.querySelector('.structItem-title .label');
      const authorLink = item.querySelector('.structItem-parts li:not(.structItem-startDate) a.username');
      const author = collapseWhitespace(item.getAttribute('data-author') || (authorLink && authorLink.textContent));
      const startedAt = readTimeValue(item.querySelector('.structItem-startDate time') || item.querySelector('.structItem-startDate'));
      const lastActivityAt = readTimeValue(item.querySelector('time.structItem-latestDate') || item.querySelector('.structItem-cell--latest time'));
      if (startedAt === null && lastActivityAt === null) {
        continue;
      }

      const record = normalizeThreadRecord({
        id: threadPath.id,
        slug: threadPath.slug,
        title,
        prefix: prefixNode ? collapseWhitespace(prefixNode.textContent) : '',
        author,
        startedAt: startedAt === null ? lastActivityAt : startedAt,
        lastActivityAt: lastActivityAt === null ? startedAt : lastActivityAt,
        forumId: forum.id,
      }, { allowedForums });
      if (!record) {
        continue;
      }
      const previous = parsed.get(record.id);
      if (!previous || record.lastActivityAt >= previous.lastActivityAt) {
        parsed.set(record.id, record);
      }
    }
    return [...parsed.values()];
  }

  function parseRssFeed(xmlText, {
    defaultForum = null,
    allowedForums = PUBLIC_FORUMS,
    DOMParserImpl = typeof DOMParser === 'function' ? DOMParser : null,
  } = {}) {
    if (typeof DOMParserImpl !== 'function' || typeof xmlText !== 'string' || !xmlText.trim()) {
      return [];
    }
    let doc;
    try {
      doc = new DOMParserImpl().parseFromString(xmlText, 'text/xml');
    } catch {
      return [];
    }
    if (!doc || doc.getElementsByTagName('parsererror').length) {
      return [];
    }
    const childByNames = (element, names) => {
      for (const child of Array.from(element.children || [])) {
        if (names.includes(child.localName) || names.includes(child.tagName) || names.includes(child.nodeName)) {
          return child;
        }
      }
      return null;
    };
    const textOf = (element) => (element ? collapseWhitespace(element.textContent) : '');
    const parsed = new Map();
    for (const item of Array.from(doc.getElementsByTagName('item'))) {
      const title = textOf(childByNames(item, ['title']));
      const linkText = textOf(childByNames(item, ['link']));
      const guidText = textOf(childByNames(item, ['guid']));
      const threadPath = parseThreadUrl(linkText || guidText);
      if (!title || !threadPath) {
        continue;
      }
      const publishedAt = Date.parse(textOf(childByNames(item, ['pubDate'])));
      if (!Number.isFinite(publishedAt)) {
        continue;
      }

      let forum = defaultForum;
      const category = childByNames(item, ['category']);
      const domain = category && category.getAttribute('domain');
      if (domain) {
        try {
          const forumUrl = new URL(domain, `${SITE_ORIGIN}/`);
          const forumId = forumUrl.origin === SITE_ORIGIN ? parseForumId(forumUrl.pathname) : null;
          if (!forumId) {
            continue;
          }
          forum = { id: forumId, label: collapseWhitespace(category.textContent) };
        } catch {
          continue;
        }
      }
      if (!forum || !forum.id) {
        continue;
      }

      const creator = textOf(childByNames(item, ['creator', 'dc:creator']));
      const authorFallback = textOf(childByNames(item, ['author']));
      const author = creator || (/\(([^()]+)\)\s*$/.exec(authorFallback) || [])[1] || authorFallback;
      const record = normalizeThreadRecord({
        id: threadPath.id,
        slug: threadPath.slug,
        title,
        prefix: '',
        author,
        startedAt: publishedAt,
        lastActivityAt: publishedAt,
        forumId: forum.id,
      }, { allowedForums });
      if (!record) {
        continue;
      }
      const previous = parsed.get(record.id);
      if (!previous || record.lastActivityAt >= previous.lastActivityAt) {
        parsed.set(record.id, record);
      }
    }
    return [...parsed.values()];
  }

  function findNextPageUrl(doc, currentUrl) {
    if (!doc || detectChallenge(doc)) {
      return null;
    }
    const link = doc.querySelector('.pageNav-jump--next[href]')
      || doc.querySelector('a.pageNav-jump--next[href]')
      || doc.querySelector('.pageNav a[rel="next"][href]');
    if (!link) {
      return null;
    }
    let next;
    try {
      next = new URL(link.getAttribute('href'), currentUrl);
    } catch {
      return null;
    }
    if (next.protocol !== 'https:' || next.origin !== SITE_ORIGIN) {
      return null;
    }
    return next.href;
  }

  function findPrevPageUrl(doc, currentUrl) {
    if (!doc || detectChallenge(doc)) {
      return null;
    }
    const link = doc.querySelector('.pageNav-jump--prev[href]')
      || doc.querySelector('a.pageNav-jump--prev[href]')
      || doc.querySelector('.pageNavSimple-el--prev[href]');
    if (!link) {
      return null;
    }
    let prev;
    try {
      prev = new URL(link.getAttribute('href'), currentUrl);
    } catch {
      return null;
    }
    if (prev.protocol !== 'https:' || prev.origin !== SITE_ORIGIN) {
      return null;
    }
    return prev.href;
  }

  function extractPostText(element) {
    if (!element) {
      return '';
    }
    const clone = element.cloneNode(true);
    for (const ignored of Array.from(clone.querySelectorAll('.bbCodeQuote, .message-signature, script, style, img, svg, oembed'))) {
      ignored.remove();
    }
    const text = collapseWhitespace(clone.textContent || '');
    return text.length > POST_MAX_TEXT_LENGTH ? text.slice(0, POST_MAX_TEXT_LENGTH) : text;
  }

  function parsePostPage(doc, { threadId = '', currentUrl = `${SITE_ORIGIN}/` } = {}) {
    if (!doc || detectChallenge(doc)) {
      return { posts: [], prevUrl: null };
    }
    const parsed = new Map();
    for (const message of Array.from(doc.querySelectorAll('article.message[data-content^="post-"]'))) {
      const content = message.getAttribute('data-content') || '';
      const idMatch = /^post-([1-9]\d{0,14})$/.exec(content);
      if (!idMatch) {
        continue;
      }
      const postId = idMatch[1];
      const time = message.querySelector('.message-attribution-main time.u-dt')
        || message.querySelector('.message-content time.u-dt')
        || message.querySelector('time.u-dt');
      const postedAt = readTimeValue(time);
      if (postedAt === null) {
        continue;
      }
      const body = message.querySelector('.message-userContent .bbWrapper')
        || message.querySelector('.message-body .bbWrapper');
      const text = extractPostText(body);
      if (!text) {
        continue;
      }
      const previous = parsed.get(postId);
      if (!previous || postedAt >= previous.postedAt) {
        parsed.set(postId, { id: postId, postedAt, text });
      }
    }
    return {
      posts: [...parsed.values()].sort((left, right) => left.postedAt - right.postedAt || Number(left.id) - Number(right.id)),
      prevUrl: findPrevPageUrl(doc, currentUrl),
    };
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
    });
  }

  function openDatabase(idb, name = DB_NAME, version = DB_VERSION) {
    if (!idb) {
      return Promise.reject(new Error('IndexedDB is unavailable'));
    }
    return new Promise((resolve, reject) => {
      let request;
      try {
        request = idb.open(name, version);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('threads')) {
          const threads = db.createObjectStore('threads', { keyPath: 'id' });
          threads.createIndex('lastActivityAt', 'lastActivityAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open IndexedDB'));
      request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked'));
    });
  }

  async function getAllThreads(db) {
    const transaction = db.transaction('threads', 'readonly');
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore('threads').getAll());
    await done;
    return Array.isArray(records) ? records : [];
  }

  async function getMeta(db, key, fallback = null) {
    const transaction = db.transaction('meta', 'readonly');
    const done = transactionDone(transaction);
    const row = await requestResult(transaction.objectStore('meta').get(key));
    await done;
    return row && hasOwn(row, 'value') ? row.value : fallback;
  }

  async function setMeta(db, key, value) {
    const transaction = db.transaction('meta', 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore('meta').put({ key, value });
    await done;
  }

  async function deleteMeta(db, key) {
    const transaction = db.transaction('meta', 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore('meta').delete(key);
    await done;
  }

  async function upsertThreads(db, records, { allowedForums = PUBLIC_FORUMS } = {}) {
    const incoming = new Map();
    for (const raw of Array.isArray(records) ? records : []) {
      const record = normalizeThreadRecord(raw, { allowedForums });
      if (!record) {
        continue;
      }
      const previous = incoming.get(record.id);
      if (!previous || record.lastActivityAt >= previous.lastActivityAt) {
        incoming.set(record.id, record);
      }
    }
    const summary = { inserted: 0, updated: 0, unchanged: 0 };
    if (!incoming.size) {
      return summary;
    }

    const existing = new Map((await getAllThreads(db)).map((thread) => [thread.id, thread]));
    const transaction = db.transaction('threads', 'readwrite');
    const done = transactionDone(transaction);
    const store = transaction.objectStore('threads');
    for (const record of incoming.values()) {
      const previous = existing.get(record.id);
      if (!previous) {
        store.put(record);
        summary.inserted += 1;
        continue;
      }
      if (record.lastActivityAt < previous.lastActivityAt) {
        summary.unchanged += 1;
        continue;
      }
      const previousKeys = Object.keys(previous);
      const same = previousKeys.length === Object.keys(record).length
        && Object.keys(record).every((key) => previous[key] === record[key]);
      if (same) {
        summary.unchanged += 1;
        continue;
      }
      store.put(record);
      summary.updated += 1;
    }
    await done;
    return summary;
  }

  async function pruneExpiredThreads(db, cutoff) {
    const records = await getAllThreads(db);
    const expiredIds = records
      .filter((record) => !Number.isFinite(record.lastActivityAt) || record.lastActivityAt < cutoff)
      .map((record) => record.id);
    if (!expiredIds.length) {
      return 0;
    }
    const transaction = db.transaction('threads', 'readwrite');
    const done = transactionDone(transaction);
    const store = transaction.objectStore('threads');
    for (const id of expiredIds) {
      store.delete(id);
    }
    await done;
    return expiredIds.length;
  }

  function validateSharedIndex(payload, { now = Date.now(), windowDays = WINDOW_DAYS, allowedForums = PUBLIC_FORUMS } = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Index payload must be an object');
    }
    if (payload.format !== INDEX_FORMAT) {
      throw new Error('Unsupported index format');
    }
    if (payload.version !== INDEX_FORMAT_VERSION) {
      throw new Error('Unsupported index version');
    }
    if (payload.windowDays !== WINDOW_DAYS) {
      throw new Error('Unsupported index window');
    }
    if (typeof payload.generatedAt !== 'string' || !Number.isFinite(Date.parse(payload.generatedAt))) {
      throw new Error('Invalid generatedAt timestamp');
    }
    if (!payload.forums || typeof payload.forums !== 'object' || Array.isArray(payload.forums)) {
      throw new Error('Index is missing its forum list');
    }
    if (!Array.isArray(payload.threads)) {
      throw new Error('Index is missing its thread list');
    }

    const cutoff = windowCutoff(now, windowDays);
    const accepted = new Map();
    for (const raw of payload.threads) {
      const record = normalizeThreadRecord(raw, { allowedForums });
      if (!record || record.lastActivityAt < cutoff) {
        continue;
      }
      const previous = accepted.get(record.id);
      if (!previous || record.lastActivityAt >= previous.lastActivityAt) {
        accepted.set(record.id, record);
      }
    }
    return {
      generatedAt: payload.generatedAt,
      threads: [...accepted.values()],
      received: payload.threads.length,
      skipped: payload.threads.length - accepted.size,
    };
  }

  async function importSharedIndex(db, payload, { now = Date.now(), windowDays = WINDOW_DAYS, allowedForums = PUBLIC_FORUMS } = {}) {
    const validated = validateSharedIndex(payload, { now, windowDays, allowedForums });
    const upserted = await upsertThreads(db, validated.threads, { allowedForums });
    const pruned = await pruneExpiredThreads(db, windowCutoff(now, windowDays));
    return {
      ...upserted,
      pruned,
      received: validated.received,
      accepted: validated.threads.length,
      skipped: validated.received - validated.threads.length,
      generatedAt: validated.generatedAt,
    };
  }

  async function decodeIndexBytes(input) {
    let bytes;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (input instanceof ArrayBuffer) {
      bytes = new Uint8Array(input);
    } else if (ArrayBuffer.isView(input)) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else {
      throw new Error('Index data must be binary');
    }
    if (bytes.byteLength > SHARED_INDEX_MAX_BYTES) {
      throw new Error('Index file is too large');
    }

    let text;
    try {
      if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        if (typeof DecompressionStream !== 'function') {
          throw new Error('This browser cannot decompress the gzip index');
        }
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        text = await new Response(stream).text();
      } else {
        text = new TextDecoder('utf-8').decode(bytes);
      }
    } catch (error) {
      throw new Error('Could not decode index data', { cause: error });
    }
    if (text.length > SHARED_INDEX_MAX_TEXT_LENGTH) {
      throw new Error('Decompressed index is too large');
    }
    try {
      return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new Error('Could not decode index JSON', { cause: error });
    }
  }

  function resolveSharedIndexUrl(storage) {
    let candidate = '';
    try {
      candidate = String(storage && storage.getItem(SHARED_INDEX_URL_STORAGE_KEY) || '').trim();
    } catch {
      candidate = '';
    }
    if (!candidate) {
      candidate = String(SHARED_INDEX_URL || '').trim();
    }
    if (!candidate) {
      return '';
    }
    try {
      const url = new URL(candidate);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  async function refreshSharedIndex(db, {
    fetchImpl = null,
    url = '',
    now = Date.now(),
    force = false,
    maxAgeMs = SHARED_INDEX_MAX_AGE_MS,
    retryMs = SHARED_INDEX_RETRY_MS,
    allowedForums = PUBLIC_FORUMS,
  } = {}) {
    if (!url) {
      return { status: 'disabled' };
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return { status: 'error', error: 'invalid-url' };
    }
    if (parsedUrl.protocol !== 'https:') {
      return { status: 'error', error: 'https-required' };
    }
    const href = parsedUrl.href;

    const previous = await getMeta(db, META_SHARED_IMPORT, null);
    if (!force && previous && previous.source === href
      && Number.isFinite(previous.importedAt) && now - previous.importedAt < maxAgeMs) {
      return { status: 'fresh', generatedAt: previous.generatedAt, importedAt: previous.importedAt };
    }
    const retry = await getMeta(db, META_SHARED_RETRY, null);
    if (!force && retry && retry.source === href && Number.isFinite(retry.at) && now - retry.at < retryMs) {
      return { status: 'backoff', error: retry.error || 'previous-error' };
    }

    const recordFailure = async (code) => {
      await setMeta(db, META_SHARED_RETRY, { source: href, at: now, error: code });
      return { status: 'error', error: code };
    };

    if (typeof fetchImpl !== 'function') {
      return recordFailure('network');
    }
    let response;
    try {
      response = await fetchImpl(href, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
      });
    } catch {
      return recordFailure('network');
    }
    if (!response || !response.ok) {
      return recordFailure(`http-${response && response.status ? response.status : 0}`);
    }
    if (response.url) {
      try {
        if (new URL(response.url).protocol !== 'https:') {
          return recordFailure('https-required');
        }
      } catch {
        return recordFailure('invalid-index');
      }
    }

    let payload;
    try {
      payload = await decodeIndexBytes(await response.arrayBuffer());
    } catch {
      return recordFailure('decode');
    }
    let summary;
    try {
      summary = await importSharedIndex(db, payload, { now, allowedForums });
    } catch {
      return recordFailure('invalid-index');
    }
    await setMeta(db, META_SHARED_IMPORT, {
      source: href,
      importedAt: now,
      generatedAt: summary.generatedAt,
    });
    await deleteMeta(db, META_SHARED_RETRY);
    return { status: 'imported', ...summary };
  }

  function defaultSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function syncNewPosts(db, {
    fetchImpl = null,
    now = Date.now(),
    force = false,
    maxPages = NEW_POSTS_MAX_PAGES,
    pageDelayMs = NEW_POSTS_PAGE_DELAY_MS,
    sleep = defaultSleep,
    retryMs = NEW_POSTS_RETRY_MS,
    backoffMs = NEW_POSTS_BACKOFF_MS,
    DOMParserImpl = typeof DOMParser === 'function' ? DOMParser : null,
    allowedForums = PUBLIC_FORUMS,
    windowDays = WINDOW_DAYS,
    cutoff = windowCutoff(now, windowDays),
  } = {}) {
    const previous = await getMeta(db, META_NEW_POSTS, null);
    if (!force && previous && Number.isFinite(previous.nextAllowedAt) && now < previous.nextAllowedAt) {
      return { status: 'throttled', pages: 0, accepted: 0, pruned: 0, nextAllowedAt: previous.nextAllowedAt };
    }

    let pages = 0;
    let accepted = 0;
    let parsedCount = 0;
    let failure = null;
    let currentUrl = new URL(NEW_POSTS_PATH, SITE_ORIGIN).href;
    const visited = new Set();

    try {
      if (typeof fetchImpl !== 'function') {
        throw new PageFetchError('network', 'fetch is unavailable');
      }
      if (typeof DOMParserImpl !== 'function') {
        throw new PageFetchError('parser', 'DOMParser is unavailable');
      }
      while (currentUrl && pages < maxPages && !visited.has(currentUrl)) {
        visited.add(currentUrl);
        if (pages > 0 && pageDelayMs > 0) {
          await sleep(pageDelayMs);
        }
        let response;
        try {
          response = await fetchImpl(currentUrl, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
          });
        } catch {
          throw new PageFetchError('network', 'New posts request failed');
        }
        if (!response || !response.ok) {
          const status = response && response.status ? response.status : 0;
          const blocked = status === 403 || status === 429 || status === 503;
          throw new PageFetchError(blocked ? 'challenge' : `http-${status}`, `New posts request returned HTTP ${status}`);
        }

        const html = await response.text();
        const doc = new DOMParserImpl().parseFromString(html, 'text/html');
        if (detectChallenge(doc)) {
          throw new PageFetchError('challenge', 'Cloudflare challenge detected');
        }
        const pageUrl = response.url || currentUrl;
        const records = parseThreadList(doc, { defaultForum: null, allowedForums });
        pages += 1;
        parsedCount += records.length;
        const inWindow = records.filter((record) => record.lastActivityAt >= cutoff);
        if (inWindow.length) {
          const summary = await upsertThreads(db, inWindow, { allowedForums });
          accepted += summary.inserted + summary.updated;
        }
        if (!records.length) {
          break;
        }
        const oldest = records.reduce((min, record) => Math.min(min, record.lastActivityAt), Infinity);
        if (oldest < cutoff) {
          break;
        }
        const nextUrl = findNextPageUrl(doc, pageUrl);
        if (!nextUrl) {
          break;
        }
        currentUrl = nextUrl;
      }
    } catch (error) {
      failure = error instanceof PageFetchError ? error.code : 'unexpected';
    }

    const pruned = await pruneExpiredThreads(db, cutoff);
    if (failure) {
      const nextAllowedAt = now + (failure === 'challenge' ? backoffMs : retryMs);
      await setMeta(db, META_NEW_POSTS, {
        lastSuccessAt: pages > 0 ? now : (previous && previous.lastSuccessAt) || null,
        nextAllowedAt,
        lastError: failure,
      });
      return { status: 'error', error: failure, pages, accepted, pruned, nextAllowedAt };
    }

    const nextAllowedAt = now + NEW_POSTS_MAX_AGE_MS;
    await setMeta(db, META_NEW_POSTS, { lastSuccessAt: now, nextAllowedAt, lastError: null });
    return { status: 'updated', pages, accepted, parsed: parsedCount, pruned, nextAllowedAt };
  }

  async function scanPublicForums(db, {
    fetchImpl = null,
    now = Date.now(),
    force = false,
    pageDelayMs = FORUM_SCAN_PAGE_DELAY_MS,
    sleep = defaultSleep,
    retryMs = FORUM_SCAN_RETRY_MS,
    backoffMs = FORUM_SCAN_BACKOFF_MS,
    DOMParserImpl = typeof DOMParser === 'function' ? DOMParser : null,
    allowedForums = PUBLIC_FORUMS,
    windowDays = WINDOW_DAYS,
    cutoff = windowCutoff(now, windowDays),
    onProgress = null,
  } = {}) {
    const forumIds = Object.keys(allowedForums).map(Number);
    const total = forumIds.length;
    const previous = await getMeta(db, META_FORUM_SCAN, null);
    if (!force && previous && Number.isFinite(previous.nextAllowedAt) && now < previous.nextAllowedAt) {
      return { status: 'throttled', scanned: 0, total, accepted: 0, pruned: 0, nextAllowedAt: previous.nextAllowedAt };
    }

    let scanned = 0;
    let accepted = 0;
    let failure = null;
    try {
      if (typeof fetchImpl !== 'function') {
        throw new PageFetchError('network', 'fetch is unavailable');
      }
      if (typeof DOMParserImpl !== 'function') {
        throw new PageFetchError('parser', 'DOMParser is unavailable');
      }
      for (const forumId of forumIds) {
        if (scanned > 0 && pageDelayMs > 0) {
          await sleep(pageDelayMs);
        }
        let response;
        try {
          response = await fetchImpl(`${SITE_ORIGIN}/forums/${forumId}/`, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
          });
        } catch {
          throw new PageFetchError('network', 'Forum page request failed');
        }
        if (!response || !response.ok) {
          const status = response && response.status ? response.status : 0;
          const blocked = status === 403 || status === 429 || status === 503;
          throw new PageFetchError(blocked ? 'challenge' : `http-${status}`, `Forum page returned HTTP ${status}`);
        }
        const html = await response.text();
        const doc = new DOMParserImpl().parseFromString(html, 'text/html');
        if (detectChallenge(doc)) {
          throw new PageFetchError('challenge', 'Cloudflare challenge detected');
        }
        scanned += 1;
        const records = parseThreadList(doc, {
          defaultForum: { id: forumId },
          allowedForums,
        }).filter((record) => record.lastActivityAt >= cutoff);
        if (records.length) {
          const summary = await upsertThreads(db, records, { allowedForums });
          accepted += summary.inserted + summary.updated;
        }
        if (typeof onProgress === 'function' && (scanned % FORUM_SCAN_PROGRESS_EVERY === 0 || scanned === total)) {
          try {
            await onProgress({ scanned, total, accepted });
          } catch {
            // A rendering error must never abort the scan.
          }
        }
      }
    } catch (error) {
      failure = error instanceof PageFetchError ? error.code : 'unexpected';
    }

    const pruned = await pruneExpiredThreads(db, cutoff);
    if (failure) {
      const nextAllowedAt = now + (failure === 'challenge' ? backoffMs : retryMs);
      await setMeta(db, META_FORUM_SCAN, {
        lastSuccessAt: (previous && previous.lastSuccessAt) || null,
        nextAllowedAt,
        lastError: failure,
      });
      return { status: 'error', error: failure, scanned, total, accepted, pruned, nextAllowedAt };
    }

    const nextAllowedAt = now + FORUM_SCAN_MAX_AGE_MS;
    await setMeta(db, META_FORUM_SCAN, { lastSuccessAt: now, nextAllowedAt, lastError: null });
    return { status: 'updated', scanned, total, accepted, pruned, nextAllowedAt };
  }

  function getSearchPageInfo(locationObj) {
    if (!locationObj || !locationObj.href) {
      return null;
    }
    let url;
    try {
      url = new URL(locationObj.href);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' || url.hostname !== 'kitty-kats.net') {
      return null;
    }
    if (!/^\/search(?:\/(?:\d+|search))?\/?$/.test(url.pathname)) {
      return null;
    }
    const fromQuery = collapseWhitespace(url.searchParams.get('q'));
    const fromKeywords = url.pathname.replace(/\/+$/, '') === '/search/search'
      ? collapseWhitespace(url.searchParams.get('keywords'))
      : '';
    return { query: fromQuery || fromKeywords, url: url.href };
  }

  function getSearchRequest(locationObj) {
    const page = getSearchPageInfo(locationObj);
    if (!page || !page.query || !tokenizeTitle(page.query).length) {
      return null;
    }
    return { query: page.query, url: page.url };
  }

  function formatDate(timestamp) {
    try {
      return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(timestamp));
    } catch {
      return new Date(timestamp).toISOString().slice(0, 10);
    }
  }

  function formatCount(value) {
    try {
      return new Intl.NumberFormat('en-US').format(value);
    } catch {
      return String(value);
    }
  }

  function buildIndexStatus(threadCount, sync) {
    const parts = [`Local index: ${formatCount(threadCount)} threads within ${WINDOW_DAYS} days.`];
    const sharedStatus = sync && sync.shared && sync.shared.status;
    if (sharedStatus === 'imported') {
      parts.push('Shared index updated.');
    } else if (sharedStatus === 'error') {
      parts.push('Shared index unavailable; showing saved local data.');
    }
    const postsStatus = sync && sync.newPosts && sync.newPosts.status;
    if (postsStatus === 'updated') {
      parts.push('New posts checked.');
    } else if (postsStatus === 'error') {
      parts.push('New posts update failed; showing saved local data.');
    }
    const scan = sync && sync.forumScan;
    if (scan && scan.status === 'scanning') {
      parts.push(`Scanning public forum pages (${scan.scanned || 0}/${scan.total || 0})...`);
    } else if (scan && scan.status === 'updated') {
      parts.push('Public forum pages checked.');
    } else if (scan && scan.status === 'error') {
      parts.push('Public forum scan stopped early; showing saved local data.');
    }
    return parts.join(' ');
  }

  function findInsertionPoint(doc) {
    const own = doc.getElementById(RESULTS_ID);
    const content = doc.querySelector('.p-body-pageContent');
    if (content) {
      const children = [...content.children].filter((element) => element !== own);
      const nativeResult = children.find((element) => element.matches('div.block, section.block, .block--searchResults')
        && !element.matches('form')
        && !element.querySelector('form[action*="/search/search"]'));
      if (nativeResult) {
        return { parent: content, before: nativeResult };
      }
      const form = children.find((element) => element.matches('form[action*="/search/search"]'))
        || children.find((element) => element.matches('form.block'));
      if (form) {
        return { parent: content, before: form.nextElementSibling };
      }
      return { parent: content, before: children[0] || null };
    }
    const fallback = doc.querySelector('.p-body-main') || doc.body;
    return fallback ? { parent: fallback, before: fallback.firstElementChild } : null;
  }

  function ensureResultsStyle(doc) {
    if (doc.getElementById(STYLE_ID)) {
      return;
    }
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = RESULTS_STYLE;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function buildResultsBlock(doc, { query, matches, total, totalThreads, status, limit, sortMode = DEFAULT_SORT_MODE, onSortChange = null, forumFilter = DEFAULT_FORUM_FILTER, onForumFilterChange = null, postSearchEnabled = false, onPostSearchChange = null, onResultClick = null }) {
    const section = doc.createElement('section');
    section.id = RESULTS_ID;
    section.className = 'block kk-title-search';
    section.setAttribute('aria-labelledby', RESULTS_HEADING_ID);

    const container = doc.createElement('div');
    container.className = 'block-container';
    section.appendChild(container);

    const heading = doc.createElement('h2');
    heading.id = RESULTS_HEADING_ID;
    heading.className = 'block-header kk-title-search__header';
    heading.appendChild(doc.createTextNode('Local title matches '));
    const count = doc.createElement('span');
    count.className = 'kk-title-search__count';
    count.textContent = `(${formatCount(total)})`;
    heading.appendChild(count);

    const controls = doc.createElement('span');
    controls.className = 'kk-title-search__controls';

    if (typeof onPostSearchChange === 'function') {
      const postButton = doc.createElement('button');
      postButton.type = 'button';
      postButton.className = `kk-title-search__sort-button kk-title-search__post-toggle${postSearchEnabled ? ' is-active' : ''}`;
      postButton.setAttribute('data-post-search', postSearchEnabled ? 'on' : 'off');
      postButton.setAttribute('aria-pressed', String(Boolean(postSearchEnabled)));
      postButton.setAttribute('aria-label', 'Search public post text (opt-in)');
      postButton.textContent = postSearchEnabled ? 'Post text: On' : 'Post text: Off';
      postButton.addEventListener('click', () => {
        onPostSearchChange(!postSearchEnabled);
      });
      controls.appendChild(postButton);
    }

    if (totalThreads > 0 && typeof onForumFilterChange === 'function') {
      const filterControl = doc.createElement('span');
      filterControl.className = 'kk-title-search__filter';
      filterControl.appendChild(doc.createTextNode('Forum: '));
      const select = doc.createElement('select');
      select.className = 'kk-title-search__forum-filter';
      select.setAttribute('aria-label', 'Filter local results by forum');
      const allOption = doc.createElement('option');
      allOption.value = DEFAULT_FORUM_FILTER;
      allOption.textContent = 'All forums';
      select.appendChild(allOption);
      const forumOptions = Object.entries(PUBLIC_FORUMS)
        .sort((left, right) => left[1].localeCompare(right[1]));
      for (const [id, label] of forumOptions) {
        const option = doc.createElement('option');
        option.value = id;
        option.textContent = label;
        select.appendChild(option);
      }
      select.value = normalizeForumFilter(forumFilter);
      select.addEventListener('change', () => {
        const next = normalizeForumFilter(select.value);
        if (next !== normalizeForumFilter(forumFilter)) {
          onForumFilterChange(next);
        }
      });
      filterControl.appendChild(select);
      controls.appendChild(filterControl);
    }

    if (matches.length && typeof onSortChange === 'function') {
      const sortControl = doc.createElement('span');
      sortControl.className = 'kk-title-search__sort';
      sortControl.appendChild(doc.createTextNode('Sort: '));
      for (const [value, label] of [[SORT_MODES.NEWEST, 'Newest'], [SORT_MODES.RELEVANCE, 'Relevance']]) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = `kk-title-search__sort-button${value === sortMode ? ' is-active' : ''}`;
        button.setAttribute('data-sort-mode', value);
        button.setAttribute('aria-pressed', String(value === sortMode));
        button.textContent = label;
        button.addEventListener('click', () => {
          if (value !== sortMode) {
            onSortChange(value);
          }
        });
        sortControl.appendChild(button);
      }
      controls.appendChild(sortControl);
    }

    if (controls.children.length) {
      heading.appendChild(controls);
    }
    container.appendChild(heading);

    const body = doc.createElement('div');
    body.className = 'block-body';
    container.appendChild(body);

    const statusLine = doc.createElement('div');
    statusLine.className = 'kk-title-search__status';
    statusLine.textContent = status;
    body.appendChild(statusLine);

    if (!matches.length) {
      const empty = doc.createElement('div');
      empty.className = 'kk-title-search__empty';
      const activeFilter = normalizeForumFilter(forumFilter);
      empty.textContent = totalThreads === 0
        ? 'The local index is empty. It is filled from a configured shared index and from New posts. The board results below are unchanged.'
        : activeFilter !== DEFAULT_FORUM_FILTER
          ? `No local title matches for "${query}" in ${PUBLIC_FORUMS[activeFilter]}. The board results below still cover older threads.`
          : `No local title matches for "${query}". The board results below still cover older threads.`;
      body.appendChild(empty);
      return section;
    }

    const list = doc.createElement('ol');
    list.className = 'kk-title-search__list';
    for (const { thread } of matches.slice(0, limit)) {
      const item = doc.createElement('li');
      item.className = 'kk-title-search__item';

      const titleLine = doc.createElement('div');
      titleLine.className = 'kk-title-search__title';
      if (thread.prefix) {
        const prefix = doc.createElement('span');
        prefix.className = 'label label--primary kk-title-search__prefix';
        prefix.textContent = thread.prefix;
        titleLine.appendChild(prefix);
        titleLine.appendChild(doc.createTextNode(' '));
      }
      const link = doc.createElement('a');
      link.href = buildThreadUrl(thread);
      link.textContent = thread.title;
      if (typeof onResultClick === 'function') {
        link.addEventListener('click', () => onResultClick(link.getAttribute('href')));
      }
      titleLine.appendChild(link);
      item.appendChild(titleLine);

      const metaParts = [];
      if (thread.forumLabel) {
        metaParts.push(`Forum: ${thread.forumLabel}`);
      }
      if (thread.author) {
        metaParts.push(`Author: ${thread.author}`);
      }
      if (Number.isFinite(thread.lastActivityAt)) {
        metaParts.push(`Last activity: ${formatDate(thread.lastActivityAt)}`);
      }
      const meta = doc.createElement('div');
      meta.className = 'kk-title-search__meta';
      meta.textContent = metaParts.join(' \u00b7 ');
      item.appendChild(meta);

      list.appendChild(item);
    }
    body.appendChild(list);

    if (total > limit) {
      const note = doc.createElement('div');
      note.className = 'kk-title-search__note';
      note.textContent = `Showing the first ${formatCount(limit)} of ${formatCount(total)} matches. Refine the query to narrow the list.`;
      body.appendChild(note);
    }
    return section;
  }

  function injectLocalResults({
    doc,
    query,
    threads,
    now = Date.now(),
    status = '',
    limit = MAX_RESULTS,
    allowedForums = PUBLIC_FORUMS,
    sortMode = DEFAULT_SORT_MODE,
    onSortChange = null,
    forumFilter = DEFAULT_FORUM_FILTER,
    onForumFilterChange = null,
    postSearchEnabled = false,
    onPostSearchChange = null,
    onResultClick = null,
  }) {
    const existing = doc.getElementById(RESULTS_ID);
    if (existing) {
      existing.remove();
    }
    const matches = searchThreads(threads, query, { now, allowedForums, sortMode, forumFilter });
    ensureResultsStyle(doc);
    const block = buildResultsBlock(doc, {
      query,
      matches,
      total: matches.length,
      totalThreads: Array.isArray(threads) ? threads.length : 0,
      status,
      limit,
      sortMode,
      onSortChange,
      forumFilter,
      onForumFilterChange,
      postSearchEnabled,
      onPostSearchChange,
      onResultClick,
    });
    const point = findInsertionPoint(doc);
    if (!point) {
      return { inserted: false, total: matches.length, shown: Math.min(matches.length, limit) };
    }
    if (point.before && point.before.parentNode === point.parent) {
      point.parent.insertBefore(block, point.before);
    } else {
      point.parent.appendChild(block);
    }
    return { inserted: true, total: matches.length, shown: Math.min(matches.length, limit) };
  }

  function validatePostManifest(payload, { allowedForums = PUBLIC_FORUMS } = {}) {
    if (!payload || payload.format !== POST_MANIFEST_FORMAT || payload.version !== POST_MANIFEST_VERSION
      || payload.windowDays !== WINDOW_DAYS || !Array.isArray(payload.chunks)) {
      return null;
    }
    if (Number.isNaN(Date.parse(payload.generatedAt))) {
      return null;
    }
    const chunks = [];
    const seenFiles = new Set();
    for (const raw of payload.chunks) {
      const forumId = Number(raw && raw.forumId);
      const file = raw && typeof raw.file === 'string' ? raw.file.trim() : '';
      if (!Number.isInteger(forumId) || !hasOwn(allowedForums, String(forumId))) {
        continue;
      }
      if (!file || file.includes('/') || file.includes('\\') || file.includes('..') || !file.endsWith('.json.gz') || seenFiles.has(file)) {
        continue;
      }
      seenFiles.add(file);
      chunks.push({ forumId, file });
    }
    if (!chunks.length) {
      return null;
    }
    return { generatedAt: new Date(payload.generatedAt).toISOString(), chunks };
  }

  function isValidPostId(postId) {
    return /^[1-9]\d{0,14}$/.test(postId) || /^rss-[a-z0-9-]{1,80}$/.test(postId);
  }

  function normalizePostUrl(value) {
    if (typeof value !== 'string' || !value.trim()) {
      return '';
    }
    try {
      const url = new URL(value.trim());
      if (url.protocol !== 'https:' || url.origin !== SITE_ORIGIN) {
        return '';
      }
      if (!/^\/threads\/(?:[^/]+\.)?[1-9]\d{0,14}\/[^?#]*$/.test(url.pathname)) {
        return '';
      }
      return url.href;
    } catch {
      return '';
    }
  }

  function validatePostIndex(payload, {
    now = Date.now(),
    windowDays = WINDOW_DAYS,
    allowedForums = PUBLIC_FORUMS,
  } = {}) {
    if (!payload || payload.format !== POST_INDEX_FORMAT || payload.version !== POST_INDEX_VERSION
      || payload.windowDays !== WINDOW_DAYS || !Array.isArray(payload.threads)) {
      return null;
    }
    if (Number.isNaN(Date.parse(payload.generatedAt))) {
      return null;
    }
    const forumId = Number(payload.forumId);
    if (!Number.isInteger(forumId) || !hasOwn(allowedForums, String(forumId))) {
      return null;
    }
    const cutoff = windowCutoff(now, windowDays);
    const threads = [];
    const threadIds = new Set();
    for (const rawThread of payload.threads) {
      if (!rawThread) {
        continue;
      }
      const id = String(rawThread.id == null ? '' : rawThread.id);
      const slug = typeof rawThread.slug === 'string' ? rawThread.slug : '';
      const title = collapseWhitespace(rawThread.title);
      if (!/^[1-9]\d{0,14}$/.test(id) || !isValidSlug(slug) || !title || title.length > 600 || threadIds.has(id)) {
        continue;
      }
      const posts = [];
      const postIds = new Set();
      for (const rawPost of Array.isArray(rawThread.posts) ? rawThread.posts : []) {
        if (!rawPost) {
          continue;
        }
        const postId = String(rawPost.id == null ? '' : rawPost.id);
        const postedAt = Number(rawPost.postedAt);
        const text = collapseWhitespace(rawPost.text);
        if (!isValidPostId(postId) || postIds.has(postId) || !Number.isFinite(postedAt)
          || postedAt < cutoff || !text) {
          continue;
        }
        postIds.add(postId);
        const url = normalizePostUrl(rawPost.url);
        const entry = {
          id: postId,
          postedAt,
          text: text.length > POST_MAX_TEXT_LENGTH ? text.slice(0, POST_MAX_TEXT_LENGTH) : text,
        };
        if (url) {
          entry.url = url;
        }
        if (rawPost.source === 'rss') {
          entry.source = 'rss';
        }
        posts.push(entry);
      }
      if (!posts.length) {
        continue;
      }
      posts.sort((left, right) => left.postedAt - right.postedAt || Number(left.id) - Number(right.id));
      threadIds.add(id);
      threads.push({ id, slug, title, forumId, forumLabel: allowedForums[String(forumId)], posts });
    }
    return {
      generatedAt: new Date(payload.generatedAt).toISOString(),
      forumId,
      forumLabel: allowedForums[String(forumId)],
      threads,
    };
  }

  function buildPostExcerpt(text, queryTokens, maxLength = 220) {
    const clean = collapseWhitespace(text);
    if (clean.length <= maxLength) {
      return clean;
    }
    const lower = clean.toLowerCase();
    let best = -1;
    for (const token of queryTokens) {
      const index = lower.indexOf(token);
      if (index >= 0 && (best < 0 || index < best)) {
        best = index;
      }
    }
    if (best < 0) {
      return `${clean.slice(0, maxLength).trim()}\u2026`;
    }
    const start = Math.max(0, best - 80);
    const end = Math.min(clean.length, start + maxLength);
    return `${start > 0 ? '\u2026' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '\u2026' : ''}`;
  }

  function getPostTokenData(post) {
    if (!post || typeof post.text !== 'string') {
      return null;
    }
    const cached = POST_TOKEN_CACHE.get(post);
    if (cached) {
      return cached;
    }
    const normalized = normalizeText(post.text);
    const entry = normalized
      ? { normalized, tokens: normalized.split(' '), tokenSet: new Set(normalized.split(' ')) }
      : null;
    POST_TOKEN_CACHE.set(post, entry);
    return entry;
  }

  function buildPostMatch(thread, post, queryTokens, allowedForums) {
    if (!post || !Number.isFinite(post.postedAt) || typeof post.text !== 'string') {
      return null;
    }
    const data = getPostTokenData(post);
    if (!data) {
      return null;
    }
    if (!queryTokens.every((token) => data.tokenSet.has(token))) {
      return null;
    }
    const phrase = containsPhrase(data.tokens, queryTokens);
    let occurrences = 0;
    for (const token of data.tokens) {
      if (queryTokens.includes(token)) {
        occurrences += 1;
      }
    }
    return {
      thread,
      post,
      forumLabel: allowedForums[String(thread.forumId)],
      excerpt: buildPostExcerpt(post.text, queryTokens),
      score: (phrase ? 1000 : 0) + occurrences,
      phrase,
    };
  }

  function sortPostMatches(matches, sortMode, limit) {
    const mode = normalizeSortMode(sortMode);
    matches.sort((left, right) => {
      if (mode === SORT_MODES.RELEVANCE) {
        if (left.phrase !== right.phrase) {
          return left.phrase ? -1 : 1;
        }
        if (left.score !== right.score) {
          return right.score - left.score;
        }
      }
      if (right.post.postedAt !== left.post.postedAt) {
        return right.post.postedAt - left.post.postedAt;
      }
      if (right.thread.id !== left.thread.id) {
        return String(right.thread.id).localeCompare(String(left.thread.id));
      }
      return String(right.post.id).localeCompare(String(left.post.id));
    });
    return matches.slice(0, limit);
  }

  function searchPostThreads(threads, query, {
    now = Date.now(),
    windowDays = WINDOW_DAYS,
    allowedForums = PUBLIC_FORUMS,
    forumFilter = DEFAULT_FORUM_FILTER,
    sortMode = DEFAULT_SORT_MODE,
    limit = POST_SEARCH_MAX_RESULTS,
  } = {}) {
    const queryTokens = tokenizeTitle(query);
    if (!queryTokens.length || !Array.isArray(threads)) {
      return [];
    }
    const cutoff = windowCutoff(now, windowDays);
    const forum = normalizeForumFilter(forumFilter, allowedForums);
    const matches = [];
    for (const thread of threads) {
      if (!thread || !hasOwn(allowedForums, String(thread.forumId))) {
        continue;
      }
      if (forum !== DEFAULT_FORUM_FILTER && String(thread.forumId) !== forum) {
        continue;
      }
      for (const post of Array.isArray(thread.posts) ? thread.posts : []) {
        if (!post || !Number.isFinite(post.postedAt) || post.postedAt < cutoff) {
          continue;
        }
        const match = buildPostMatch(thread, post, queryTokens, allowedForums);
        if (match) {
          matches.push(match);
        }
      }
    }
    return sortPostMatches(matches, sortMode, limit);
  }

  async function searchPostThreadsAsync(threads, query, {
    now = Date.now(),
    windowDays = WINDOW_DAYS,
    allowedForums = PUBLIC_FORUMS,
    forumFilter = DEFAULT_FORUM_FILTER,
    sortMode = DEFAULT_SORT_MODE,
    limit = POST_SEARCH_MAX_RESULTS,
    yieldMs = POST_SEARCH_YIELD_MS,
    isCancelled = null,
    scheduleYield = null,
  } = {}) {
    const queryTokens = tokenizeTitle(query);
    if (!queryTokens.length || !Array.isArray(threads)) {
      return [];
    }
    const cutoff = windowCutoff(now, windowDays);
    const forum = normalizeForumFilter(forumFilter, allowedForums);
    const matches = [];
    const yieldFn = typeof scheduleYield === 'function'
      ? scheduleYield
      : () => new Promise((resolve) => setTimeout(resolve, 0));
    let sliceStarted = Date.now();
    let checked = 0;
    for (const thread of threads) {
      if (typeof isCancelled === 'function' && isCancelled()) {
        return null;
      }
      if (!thread || !hasOwn(allowedForums, String(thread.forumId))) {
        continue;
      }
      if (forum !== DEFAULT_FORUM_FILTER && String(thread.forumId) !== forum) {
        continue;
      }
      for (const post of Array.isArray(thread.posts) ? thread.posts : []) {
        if (!post || !Number.isFinite(post.postedAt) || post.postedAt < cutoff) {
          continue;
        }
        const match = buildPostMatch(thread, post, queryTokens, allowedForums);
        if (match) {
          matches.push(match);
        }
        checked += 1;
        if (yieldMs > 0 && (checked & 255) === 0 && Date.now() - sliceStarted >= yieldMs) {
          await yieldFn();
          sliceStarted = Date.now();
          if (typeof isCancelled === 'function' && isCancelled()) {
            return null;
          }
        }
      }
    }
    return sortPostMatches(matches, sortMode, limit);
  }

  function readReturnState(store, now = Date.now(), maxAgeMs = RETURN_STATE_MAX_AGE_MS) {
    if (!store) {
      return null;
    }
    try {
      const raw = store.getItem(RETURN_STATE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.href !== 'string' || typeof parsed.listUrl !== 'string'
        || !Number.isFinite(parsed.at) || now - parsed.at > maxAgeMs || now - parsed.at < 0) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function clearReturnState(store) {
    if (!store) {
      return;
    }
    try {
      store.removeItem(RETURN_STATE_KEY);
    } catch {
      // Ignore unavailable storage.
    }
  }

  function samePageUrl(left, right) {
    try {
      const a = new URL(left);
      const b = new URL(right);
      return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
    } catch {
      return false;
    }
  }

  function readPostSearchEnabled(storage) {
    if (!storage) {
      return false;
    }
    try {
      const value = storage.getItem(POST_SEARCH_ENABLED_STORAGE_KEY);
      return value === '1' || value === 'true';
    } catch {
      return false;
    }
  }

  function writePostSearchEnabled(storage, enabled) {
    if (!storage) {
      return;
    }
    try {
      storage.setItem(POST_SEARCH_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore unavailable storage.
    }
  }

  function resolvePostIndexBase(storage) {
    let candidate = '';
    try {
      candidate = String(storage && storage.getItem(POST_INDEX_BASE_STORAGE_KEY) || '').trim();
    } catch {
      candidate = '';
    }
    if (!candidate) {
      candidate = POST_INDEX_BASE_URL;
    }
    if (!candidate) {
      return '';
    }
    try {
      const url = new URL(candidate.endsWith('/') ? candidate : `${candidate}/`);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function openPostDatabase(idb, name = POST_DB_NAME, version = POST_DB_VERSION) {
    if (!idb) {
      return Promise.reject(new Error('IndexedDB is unavailable'));
    }
    return new Promise((resolve, reject) => {
      let request;
      try {
        request = idb.open(name, version);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('postThreads')) {
          const store = db.createObjectStore('postThreads', { keyPath: 'threadId' });
          store.createIndex('forumId', 'forumId', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open post IndexedDB'));
      request.onblocked = () => reject(new Error('Post IndexedDB upgrade is blocked'));
    });
  }

  async function getAllPostThreads(db) {
    const transaction = db.transaction('postThreads', 'readonly');
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore('postThreads').getAll());
    await done;
    return Array.isArray(records) ? records : [];
  }

  async function replaceForumPosts(db, forumId, threads, chunkFile = null) {
    const transaction = db.transaction('postThreads', 'readwrite');
    const done = transactionDone(transaction);
    const store = transaction.objectStore('postThreads');
    const index = store.index('forumId');
    await new Promise((resolve, reject) => {
      const cursorRequest = index.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) {
          resolve();
          return;
        }
        const row = cursor.value || {};
        if (String(row.forumId) === String(forumId)
          && (chunkFile === null || row.chunkFile === chunkFile)) {
          store.delete(cursor.primaryKey);
        }
        cursor.continue();
      };
      cursorRequest.onerror = () => reject(cursorRequest.error || new Error('Post cursor failed'));
    });
    for (const thread of threads) {
      store.put({ threadId: thread.id, forumId, chunkFile, thread });
    }
    await done;
  }

  async function syncPostIndex(db, {
    baseUrl = '',
    fetchImpl = null,
    now = Date.now(),
    allowedForums = PUBLIC_FORUMS,
    forumFilter = DEFAULT_FORUM_FILTER,
    onProgress = null,
  } = {}) {
    if (!baseUrl) {
      return { status: 'disabled', error: 'missing-base' };
    }
    if (typeof fetchImpl !== 'function') {
      return { status: 'error', error: 'network', loadedForums: 0 };
    }
    let manifestUrl;
    try {
      manifestUrl = new URL('kk-post-manifest.json', baseUrl).href;
    } catch {
      return { status: 'error', error: 'invalid-base', loadedForums: 0 };
    }
    let response;
    try {
      response = await fetchImpl(manifestUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
      });
    } catch {
      return { status: 'error', error: 'network', loadedForums: 0 };
    }
    if (!response || !response.ok) {
      return { status: 'error', error: `http-${response && response.status ? response.status : 0}`, loadedForums: 0 };
    }
    let manifest;
    try {
      manifest = validatePostManifest(await response.json(), { allowedForums });
    } catch {
      manifest = null;
    }
    if (!manifest) {
      return { status: 'error', error: 'invalid-manifest', loadedForums: 0 };
    }
    const selectedFilter = normalizeForumFilter(forumFilter, allowedForums);
    const selectedChunks = selectedFilter === DEFAULT_FORUM_FILTER
      ? manifest.chunks
      : manifest.chunks.filter((chunk) => String(chunk.forumId) === selectedFilter);
    if (!selectedChunks.length) {
      return { status: 'error', error: 'no-chunks', loadedForums: 0 };
    }
    let loadedChunks = 0;
    let skippedCached = 0;
    let postCount = 0;
    let threadCount = 0;
    const loadedForumIds = new Set();
    for (const chunk of selectedChunks) {
      const cacheKey = `postChunk:${chunk.file}`;
      try {
        const cached = await getMeta(db, cacheKey, null);
        if (cached && cached.baseUrl === baseUrl && cached.generatedAt === manifest.generatedAt) {
          skippedCached += 1;
          loadedForumIds.add(chunk.forumId);
          threadCount += Number(cached.threadCount) || 0;
          postCount += Number(cached.postCount) || 0;
          continue;
        }
      } catch {
        // Ignore cache read errors and fetch the chunk.
      }
      try {
        const chunkUrl = new URL(chunk.file, baseUrl).href;
        const chunkResponse = await fetchImpl(chunkUrl, {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'follow',
        });
        if (!chunkResponse || !chunkResponse.ok) {
          continue;
        }
        const payload = await decodeIndexBytes(await chunkResponse.arrayBuffer());
        const validated = validatePostIndex(payload, { now, allowedForums });
        if (!validated || validated.forumId !== chunk.forumId) {
          continue;
        }
        await replaceForumPosts(db, validated.forumId, validated.threads, chunk.file);
        const chunkThreads = validated.threads.length;
        const chunkPosts = validated.threads.reduce((sum, thread) => sum + thread.posts.length, 0);
        await setMeta(db, cacheKey, {
          baseUrl,
          generatedAt: manifest.generatedAt,
          forumId: chunk.forumId,
          threadCount: chunkThreads,
          postCount: chunkPosts,
        });
        loadedChunks += 1;
        loadedForumIds.add(chunk.forumId);
        threadCount += chunkThreads;
        postCount += chunkPosts;
        if (typeof onProgress === 'function') {
          try {
            await onProgress({ loadedChunks, threadCount, postCount });
          } catch {
            // Progress errors must not abort the import.
          }
        }
      } catch {
        // Skip a broken chunk; keep other chunks and the title index working.
      }
    }
    const loadedForums = loadedForumIds.size;
    return {
      status: (loadedChunks + skippedCached) > 0 ? 'imported' : 'error',
      loadedForums,
      loadedChunks,
      skippedCached,
      threadCount,
      postCount,
      error: (loadedChunks + skippedCached) > 0 ? null : 'no-chunks',
    };
  }

  function buildPostUrl(thread, post) {
    const direct = normalizePostUrl(post && post.url);
    if (direct) {
      return direct;
    }
    const id = String(thread && thread.id || '');
    const postId = String(post && post.id || '');
    const slug = thread && thread.slug ? encodeURIComponent(thread.slug) : '';
    if (!/^[1-9]\d{0,14}$/.test(id) || !/^[1-9]\d{0,14}$/.test(postId) || !isValidSlug(thread.slug || '')) {
      return '';
    }
    return slug
      ? `${SITE_ORIGIN}/threads/${slug}.${id}/post-${postId}`
      : `${SITE_ORIGIN}/threads/${id}/post-${postId}`;
  }

  function buildPostResultsBlock(doc, {
    query,
    matches,
    total,
    status,
    limit = POST_SEARCH_MAX_RESULTS,
    sortMode = DEFAULT_SORT_MODE,
    onSortChange = null,
    forumFilter = DEFAULT_FORUM_FILTER,
    onForumFilterChange = null,
    now = Date.now(),
    onResultClick = null,
  }) {
    const section = doc.createElement('section');
    section.id = POST_RESULTS_ID;
    section.className = 'block kk-title-search kk-post-search';
    section.setAttribute('aria-labelledby', POST_RESULTS_HEADING_ID);

    const container = doc.createElement('div');
    container.className = 'block-container';
    section.appendChild(container);

    const heading = doc.createElement('h2');
    heading.id = POST_RESULTS_HEADING_ID;
    heading.className = 'block-header kk-title-search__header';
    heading.appendChild(doc.createTextNode('Local post matches '));
    const count = doc.createElement('span');
    count.className = 'kk-title-search__count';
    count.textContent = `(${formatCount(total)})`;
    heading.appendChild(count);

    const controls = doc.createElement('span');
    controls.className = 'kk-title-search__controls';
    if (typeof onForumFilterChange === 'function') {
      const filterControl = doc.createElement('span');
      filterControl.className = 'kk-title-search__filter';
      filterControl.appendChild(doc.createTextNode('Forum: '));
      const select = doc.createElement('select');
      select.className = 'kk-title-search__forum-filter';
      select.setAttribute('aria-label', 'Filter local post matches by forum');
      const allOption = doc.createElement('option');
      allOption.value = DEFAULT_FORUM_FILTER;
      allOption.textContent = 'All forums';
      select.appendChild(allOption);
      for (const [id, label] of Object.entries(PUBLIC_FORUMS).sort((a, b) => a[1].localeCompare(b[1]))) {
        const option = doc.createElement('option');
        option.value = id;
        option.textContent = label;
        select.appendChild(option);
      }
      select.value = normalizeForumFilter(forumFilter);
      select.addEventListener('change', () => {
        const next = normalizeForumFilter(select.value);
        if (next !== normalizeForumFilter(forumFilter)) {
          onForumFilterChange(next);
        }
      });
      filterControl.appendChild(select);
      controls.appendChild(filterControl);
    }
    if (matches.length && typeof onSortChange === 'function') {
      const sortControl = doc.createElement('span');
      sortControl.className = 'kk-title-search__sort';
      sortControl.appendChild(doc.createTextNode('Sort: '));
      for (const [value, label] of [[SORT_MODES.NEWEST, 'Newest'], [SORT_MODES.RELEVANCE, 'Relevance']]) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = `kk-title-search__sort-button${value === sortMode ? ' is-active' : ''}`;
        button.setAttribute('data-sort-mode', value);
        button.setAttribute('aria-pressed', String(value === sortMode));
        button.textContent = label;
        button.addEventListener('click', () => {
          if (value !== sortMode) {
            onSortChange(value);
          }
        });
        sortControl.appendChild(button);
      }
      controls.appendChild(sortControl);
    }
    if (controls.children.length) {
      heading.appendChild(controls);
    }
    container.appendChild(heading);

    const body = doc.createElement('div');
    body.className = 'block-body';
    container.appendChild(body);

    const statusLine = doc.createElement('div');
    statusLine.className = 'kk-title-search__status';
    statusLine.textContent = status;
    body.appendChild(statusLine);

    if (!matches.length) {
      const empty = doc.createElement('div');
      empty.className = 'kk-title-search__empty';
      empty.textContent = `No local post matches for "${query}".`;
      body.appendChild(empty);
      return section;
    }

    const list = doc.createElement('ol');
    list.className = 'kk-title-search__list';
    for (const match of matches.slice(0, limit)) {
      const item = doc.createElement('li');
      item.className = 'kk-title-search__item';

      const titleLine = doc.createElement('div');
      titleLine.className = 'kk-title-search__title';
      const link = doc.createElement('a');
      link.href = buildPostUrl(match.thread, match.post);
      link.textContent = match.thread.title;
      if (typeof onResultClick === 'function') {
        link.addEventListener('click', () => onResultClick(link.getAttribute('href')));
      }
      titleLine.appendChild(link);
      item.appendChild(titleLine);

      const meta = doc.createElement('div');
      meta.className = 'kk-title-search__meta';
      meta.textContent = `Forum: ${match.forumLabel} \u00b7 Post from: ${formatDate(match.post.postedAt)}`;
      item.appendChild(meta);

      const excerpt = doc.createElement('div');
      excerpt.className = 'kk-post-search__excerpt';
      excerpt.textContent = match.excerpt;
      item.appendChild(excerpt);

      list.appendChild(item);
    }
    body.appendChild(list);
    return section;
  }

  function findPostInsertionPoint(doc) {
    const own = doc.getElementById(POST_RESULTS_ID);
    const content = doc.querySelector('.p-body-pageContent');
    if (content) {
      const children = [...content.children].filter((element) => element !== own);
      const titleBlock = children.find((element) => element.id === RESULTS_ID);
      if (titleBlock) {
        return { parent: content, before: titleBlock.nextElementSibling };
      }
      const point = findInsertionPoint(doc);
      if (point) {
        return point;
      }
    }
    return findInsertionPoint(doc);
  }

  function injectPostResults({
    doc,
    query,
    postThreads,
    now = Date.now(),
    status = '',
    limit = POST_SEARCH_MAX_RESULTS,
    allowedForums = PUBLIC_FORUMS,
    sortMode = DEFAULT_SORT_MODE,
    onSortChange = null,
    forumFilter = DEFAULT_FORUM_FILTER,
    onForumFilterChange = null,
    onResultClick = null,
    precomputedMatches = null,
  }) {
    const existing = doc.getElementById(POST_RESULTS_ID);
    if (existing) {
      existing.remove();
    }
    const matches = Array.isArray(precomputedMatches)
      ? precomputedMatches.slice(0, limit)
      : searchPostThreads(postThreads, query, {
        now,
        allowedForums,
        forumFilter,
        sortMode,
        limit,
      });
    ensureResultsStyle(doc);
    const block = buildPostResultsBlock(doc, {
      query,
      matches,
      total: Array.isArray(precomputedMatches) ? precomputedMatches.length : matches.length,
      status,
      limit,
      sortMode,
      onSortChange,
      forumFilter,
      onForumFilterChange,
      now,
      onResultClick,
    });
    const point = findPostInsertionPoint(doc);
    if (!point) {
      return { inserted: false, total: matches.length, shown: Math.min(matches.length, limit) };
    }
    if (point.before && point.before.parentNode === point.parent) {
      point.parent.insertBefore(block, point.before);
    } else {
      point.parent.appendChild(block);
    }
    return { inserted: true, total: matches.length, shown: Math.min(matches.length, limit) };
  }

  function saveLastQuery(sessionStore, query, now = Date.now()) {
    const value = collapseWhitespace(query);
    if (!sessionStore || !value) {
      return;
    }
    try {
      sessionStore.setItem(LAST_QUERY_STORAGE_KEY, JSON.stringify({ query: value, at: now }));
    } catch {
      // Storage can be unavailable; the search still works on the current page.
    }
  }

  function readLastQuery(sessionStore, now = Date.now(), maxAgeMs = LAST_QUERY_MAX_AGE_MS) {
    if (!sessionStore) {
      return '';
    }
    try {
      const raw = sessionStore.getItem(LAST_QUERY_STORAGE_KEY);
      if (!raw) {
        return '';
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.query !== 'string' || !Number.isFinite(parsed.at)) {
        return '';
      }
      if (now - parsed.at > maxAgeMs || now - parsed.at < 0) {
        return '';
      }
      return collapseWhitespace(parsed.query);
    } catch {
      return '';
    }
  }

  function clearLastQuery(sessionStore) {
    if (!sessionStore) {
      return;
    }
    try {
      sessionStore.removeItem(LAST_QUERY_STORAGE_KEY);
    } catch {
      // Ignore unavailable storage.
    }
  }

  function getPrefilledSearchQuery(doc) {
    if (!doc || typeof doc.querySelector !== 'function') {
      return '';
    }
    const input = doc.querySelector('.p-body-pageContent form input[name="keywords"]')
      || doc.querySelector('form[action*="/search/search"] input[name="keywords"]');
    return collapseWhitespace(input && input.value);
  }

  function bindNativeSearchForm(doc, options = {}) {
    if (!doc || typeof doc.addEventListener !== 'function') {
      return () => {};
    }
    const listener = (event) => {
      const form = event && event.target;
      if (!form || typeof form.matches !== 'function' || !form.matches('form[action*="/search/search"]')) {
        return;
      }
      disconnectResultsObserver(doc);
      const input = form.querySelector('input[name="keywords"]');
      const query = collapseWhitespace(input && input.value);
      if (!query || !tokenizeTitle(query).length) {
        clearLastQuery(options.sessionStore);
        const existing = doc.getElementById(RESULTS_ID);
        if (existing) {
          existing.remove();
        }
        return;
      }
      const now = typeof options.now === 'function' ? options.now() : Date.now();
      saveLastQuery(options.sessionStore, query, now);
      const run = () => {
        Promise.resolve(runSearchPage({
          ...options,
          doc,
          queryOverride: query,
        })).catch(() => {});
      };
      if (typeof setTimeout === 'function') {
        setTimeout(run, 0);
      } else {
        Promise.resolve().then(run);
      }
    };
    doc.addEventListener('submit', listener, true);
    return () => {
      doc.removeEventListener('submit', listener, true);
      disconnectResultsObserver(doc);
    };
  }

  function disconnectResultsObserver(doc) {
    const observer = doc && RESULTS_OBSERVERS.get(doc);
    if (observer) {
      observer.disconnect();
      RESULTS_OBSERVERS.delete(doc);
    }
  }

  function watchLocalResults(doc, rerender, isComplete = null) {
    if (!doc || typeof rerender !== 'function') {
      return;
    }
    disconnectResultsObserver(doc);
    const MutationObserverImpl = (doc.defaultView && doc.defaultView.MutationObserver)
      || (typeof MutationObserver === 'function' ? MutationObserver : null);
    if (!MutationObserverImpl) {
      return;
    }
    const content = doc.querySelector('.p-body-pageContent');
    const targets = [];
    if (content) {
      targets.push({ target: content, options: { childList: true } });
      if (content.parentElement) {
        targets.push({ target: content.parentElement, options: { childList: true } });
      }
    } else if (doc.body || doc.documentElement) {
      targets.push({ target: doc.body || doc.documentElement, options: { childList: true } });
    }
    if (!targets.length) {
      return;
    }
    const completeCheck = () => {
      if (typeof isComplete === 'function') {
        return Boolean(isComplete());
      }
      return Boolean(doc.getElementById(RESULTS_ID));
    };
    let scheduled = false;
    const observer = new MutationObserverImpl(() => {
      if (scheduled || completeCheck()) {
        return;
      }
      scheduled = true;
      Promise.resolve().then(() => {
        scheduled = false;
        if (completeCheck()) {
          return;
        }
        try {
          rerender();
        } catch {
          // A later DOM replacement or navigation must not break the page.
        }
      });
    });
    for (const { target, options } of targets) {
      observer.observe(target, options);
    }
    RESULTS_OBSERVERS.set(doc, observer);
  }

  async function runSearchPage({
    doc = document,
    locationObj = location,
    idb = globalThis.indexedDB,
    fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    storage = null,
    now = () => Date.now(),
    dbName = DB_NAME,
    autoSync = true,
    forceShared = false,
    forceNewPosts = false,
    forceForumScan = false,
    sharedIndexUrl = undefined,
    DOMParserImpl = typeof DOMParser === 'function' ? DOMParser : null,
    pageDelayMs = NEW_POSTS_PAGE_DELAY_MS,
    forumPageDelayMs = FORUM_SCAN_PAGE_DELAY_MS,
    sleep = defaultSleep,
    queryOverride = null,
    sessionStore = null,
    postSearchEnabled = undefined,
    postIndexBase = undefined,
  } = {}) {
    const page = getSearchPageInfo(locationObj);
    if (!page) {
      return { status: 'not-search' };
    }
    const urlRequest = getSearchRequest(locationObj);
    const overrideQuery = collapseWhitespace(queryOverride);
    const query = overrideQuery || (urlRequest && urlRequest.query) || '';
    if (!query || !tokenizeTitle(query).length) {
      return { status: 'not-search' };
    }
    const request = { query, url: page.url };
    if (!idb) {
      return { status: 'error', error: 'indexeddb-unavailable' };
    }
    let db;
    let postDb = null;
    try {
      db = await openDatabase(idb, dbName);
    } catch {
      return { status: 'error', error: 'database-unavailable' };
    }

    try {
      const sync = {
        shared: { status: 'skipped' },
        newPosts: { status: 'skipped' },
        forumScan: { status: 'skipped' },
      };
      const getThreads = () => getAllThreads(db);
      let postEnabled = postSearchEnabled !== undefined
        ? Boolean(postSearchEnabled)
        : readPostSearchEnabled(storage);
      const postBaseUrl = postIndexBase !== undefined
        ? String(postIndexBase || '')
        : resolvePostIndexBase(storage);
      const postActive = () => postEnabled && Boolean(postBaseUrl);
      const postSync = {
        status: postActive() ? 'loading' : 'skipped',
        loadedForums: 0,
        threadCount: 0,
        postCount: 0,
        error: null,
      };
      let postThreads = [];
      let postDataVersion = 0;
      let postMatches = [];
      let postSearchedKey = '';
      let postSearchGeneration = 0;
      let postSearching = false;
      let threads = [];
      let sortMode = readSortMode(storage);
      let forumFilter = readForumFilter(storage);
      let titleUi = { total: 0 };

      const initialReturn = readReturnState(sessionStore, now());
      let returnState = initialReturn && samePageUrl(initialReturn.listUrl, page.url) ? initialReturn : null;
      if (initialReturn && !returnState) {
        clearReturnState(sessionStore);
      }
      const saveResultClick = (href) => {
        if (!sessionStore || !href) {
          return;
        }
        try {
          const win = doc.defaultView;
          sessionStore.setItem(RETURN_STATE_KEY, JSON.stringify({
            href,
            listUrl: page.url,
            scrollY: win && Number.isFinite(win.scrollY) ? win.scrollY : 0,
            at: now(),
          }));
        } catch {
          // Ignore unavailable storage.
        }
      };
      const restoreReturnPosition = () => {
        if (!returnState) {
          return;
        }
        const links = Array.from(doc.querySelectorAll('.kk-title-search__item a'));
        const target = links.find((link) => link.getAttribute('href') === returnState.href);
        if (!target) {
          return;
        }
        if (typeof target.scrollIntoView === 'function') {
          try {
            target.scrollIntoView({ block: 'center' });
          } catch {
            try {
              target.scrollIntoView();
            } catch {
              // Ignore scroll failures.
            }
          }
        }
        returnState = null;
        clearReturnState(sessionStore);
      };

      const renderTitle = () => {
        titleUi = injectLocalResults({
          doc,
          query: request.query,
          threads,
          now: now(),
          status: buildIndexStatus(threads.length, sync),
          sortMode,
          onSortChange: handleSortChange,
          forumFilter,
          onForumFilterChange: handleForumFilterChange,
          postSearchEnabled: postEnabled,
          onPostSearchChange: handlePostSearchChange,
          onResultClick: saveResultClick,
        });
        restoreReturnPosition();
        return titleUi;
      };

      const renderPostBlock = () => {
        if (!postActive()) {
          const existingPost = doc.getElementById(POST_RESULTS_ID);
          if (existingPost) {
            existingPost.remove();
          }
          return;
        }
        const totalPosts = postThreads.reduce((sum, thread) => sum + (Array.isArray(thread.posts) ? thread.posts.length : 0), 0);
        const parts = [`Post index: ${formatCount(totalPosts)} posts in ${formatCount(postThreads.length)} threads.`];
        if (postSync.status === 'loading') {
          parts.push('Loading post index...');
        } else if (postSync.status === 'imported') {
          parts.push('Post index updated.');
        } else if (postSync.status === 'cached') {
          parts.push('Post index unavailable; showing saved local post data.');
        } else if (postSync.status === 'error') {
          parts.push('Post index unavailable; title search still works.');
        }
        if (postSearching) {
          parts.push('Searching post text...');
        }
        injectPostResults({
          doc,
          query: request.query,
          postThreads,
          precomputedMatches: postMatches,
          now: now(),
          status: parts.join(' '),
          sortMode,
          onSortChange: handleSortChange,
          forumFilter,
          onForumFilterChange: handleForumFilterChange,
          onResultClick: saveResultClick,
        });
        restoreReturnPosition();
      };

      const rerender = () => {
        renderTitle();
        renderPostBlock();
        return titleUi;
      };

      async function runPostSearch() {
        const generation = ++postSearchGeneration;
        if (!postActive()) {
          postSearching = false;
          postMatches = [];
          postSearchedKey = '';
          renderPostBlock();
          return;
        }
        const key = `${request.query}\u0000${sortMode}\u0000${forumFilter}\u0000${postDataVersion}\u0000${postThreads.length}`;
        if (key === postSearchedKey && !postSearching) {
          renderPostBlock();
          return;
        }
        postSearching = true;
        renderPostBlock();
        const result = await searchPostThreadsAsync(postThreads, request.query, {
          now: now(),
          allowedForums: PUBLIC_FORUMS,
          forumFilter,
          sortMode,
          limit: POST_SEARCH_MAX_RESULTS,
          isCancelled: () => generation !== postSearchGeneration,
        });
        if (generation !== postSearchGeneration || result === null) {
          return;
        }
        postMatches = result;
        postSearchedKey = key;
        postSearching = false;
        renderPostBlock();
      }

      async function loadPostData(filter) {
        if (!postActive()) {
          return;
        }
        const generation = ++postSearchGeneration;
        postSearching = false;
        postSync.status = 'loading';
        renderPostBlock();
        try {
          if (!postDb) {
            postDb = await openPostDatabase(idb);
          }
          const postResult = await syncPostIndex(postDb, {
            baseUrl: postBaseUrl,
            fetchImpl,
            now: now(),
            allowedForums: PUBLIC_FORUMS,
            forumFilter: filter,
          });
          const rows = await getAllPostThreads(postDb);
          const currentFilter = normalizeForumFilter(forumFilter);
          postThreads = rows
            .map((row) => row.thread)
            .filter((thread) => thread && (currentFilter === DEFAULT_FORUM_FILTER || String(thread.forumId) === currentFilter));
          postDataVersion += 1;
          postSync.loadedForums = postResult.loadedForums || 0;
          postSync.threadCount = postResult.threadCount || 0;
          postSync.postCount = postResult.postCount || 0;
          postSync.error = postResult.error || null;
          postSync.status = postResult.status === 'imported'
            ? 'imported'
            : (postThreads.length ? 'cached' : 'error');
        } catch {
          postSync.status = 'error';
          postSync.error = 'unexpected';
        }
        if (generation !== postSearchGeneration) {
          return;
        }
        postSearchedKey = '';
        renderPostBlock();
        await runPostSearch();
      }

      const handleSortChange = (nextMode) => {
        const normalized = normalizeSortMode(nextMode);
        if (normalized === sortMode) {
          return;
        }
        sortMode = normalized;
        saveSortMode(storage, sortMode);
        renderTitle();
        void runPostSearch();
      };
      const handleForumFilterChange = (nextFilter) => {
        const normalized = normalizeForumFilter(nextFilter);
        if (normalized === forumFilter) {
          return;
        }
        forumFilter = normalized;
        saveForumFilter(storage, forumFilter);
        renderTitle();
        postSearchGeneration += 1;
        postMatches = [];
        postSearchedKey = '';
        postSearching = false;
        if (postActive()) {
          void loadPostData(forumFilter);
        } else {
          renderPostBlock();
        }
      };
      const handlePostSearchChange = (nextEnabled) => {
        const enabled = Boolean(nextEnabled);
        if (enabled === postEnabled) {
          return;
        }
        postEnabled = enabled;
        writePostSearchEnabled(storage, postEnabled);
        if (!enabled) {
          postSearchGeneration += 1;
          postMatches = [];
          postSearchedKey = '';
          postSearching = false;
          postSync.status = 'skipped';
          rerender();
          return;
        }
        postSync.status = 'loading';
        renderTitle();
        renderPostBlock();
        void loadPostData(forumFilter);
      };

      disconnectResultsObserver(doc);
      threads = await getThreads();
      let ui = renderTitle();
      renderPostBlock();
      watchLocalResults(
        doc,
        () => rerender(),
        () => Boolean(doc.getElementById(RESULTS_ID)) && (!postActive() || Boolean(doc.getElementById(POST_RESULTS_ID))),
      );

      if (postActive()) {
        await loadPostData(forumFilter);
        ui = titleUi;
      }

      if (autoSync) {
        const sharedUrl = sharedIndexUrl !== undefined ? sharedIndexUrl : resolveSharedIndexUrl(storage);
        try {
          sync.shared = await refreshSharedIndex(db, {
            fetchImpl,
            url: sharedUrl,
            now: now(),
            force: forceShared,
          });
        } catch {
          sync.shared = { status: 'error', error: 'unexpected' };
        }
        threads = await getThreads();
        ui = rerender();

        try {
          sync.newPosts = await syncNewPosts(db, {
            fetchImpl,
            now: now(),
            force: forceNewPosts,
            pageDelayMs,
            sleep,
            DOMParserImpl,
          });
        } catch {
          sync.newPosts = { status: 'error', error: 'unexpected' };
        }
        threads = await getThreads();
        ui = rerender();

        const sharedUsable = sync.shared.status === 'imported' || sync.shared.status === 'fresh';
        if (sharedUsable) {
          sync.forumScan = { status: 'skipped' };
        } else {
          const totalForums = Object.keys(PUBLIC_FORUMS).length;
          sync.forumScan = { status: 'scanning', scanned: 0, total: totalForums };
          ui = rerender();
          try {
            sync.forumScan = await scanPublicForums(db, {
              fetchImpl,
              now: now(),
              force: forceForumScan,
              pageDelayMs: forumPageDelayMs,
              sleep,
              DOMParserImpl,
              onProgress: async (progress) => {
                sync.forumScan = { status: 'scanning', ...progress };
                threads = await getThreads();
                ui = rerender();
              },
            });
          } catch {
            sync.forumScan = { status: 'error', error: 'unexpected' };
          }
          threads = await getThreads();
          ui = rerender();
        }
      }

      return {
        status: 'done',
        query: request.query,
        total: ui.total,
        threadCount: threads.length,
        sync,
      };
    } finally {
      if (postDb && typeof postDb.close === 'function') {
        postDb.close();
      }
      if (db && typeof db.close === 'function') {
        db.close();
      }
    }
  }

  const api = Object.freeze({
    SITE_ORIGIN,
    DB_NAME,
    DB_VERSION,
    WINDOW_DAYS,
    DAY_MS,
    SHARED_INDEX_URL,
    SHARED_INDEX_URL_STORAGE_KEY,
    SORT_MODE_STORAGE_KEY,
    DEFAULT_SORT_MODE,
    SORT_MODES,
    FORUM_FILTER_STORAGE_KEY,
    DEFAULT_FORUM_FILTER,
    POST_SEARCH_ENABLED_STORAGE_KEY,
    POST_INDEX_BASE_STORAGE_KEY,
    POST_DB_NAME,
    POST_DB_VERSION,
    POST_INDEX_FORMAT,
    POST_INDEX_VERSION,
    POST_MANIFEST_FORMAT,
    POST_MANIFEST_VERSION,
    POST_RESULTS_ID,
    POST_SEARCH_MAX_RESULTS,
    INDEX_FORMAT,
    INDEX_FORMAT_VERSION,
    NEW_POSTS_PATH,
    MAX_RESULTS,
    PUBLIC_FORUMS,
    normalizeText,
    tokenizeTitle,
    windowCutoff,
    isWithinWindow,
    normalizeThreadRecord,
    parseThreadPath,
    parseThreadUrl,
    buildThreadUrl,
    searchThreads,
    readSortMode,
    saveSortMode,
    normalizeSortMode,
    normalizeForumFilter,
    readForumFilter,
    saveForumFilter,
    detectChallenge,
    parseThreadList,
    parseRssFeed,
    findNextPageUrl,
    findPrevPageUrl,
    parsePostPage,
    validatePostManifest,
    validatePostIndex,
    isValidPostId,
    normalizePostUrl,
    searchPostThreads,
    searchPostThreadsAsync,
    buildPostExcerpt,
    readReturnState,
    clearReturnState,
    samePageUrl,
    buildPostUrl,
    readPostSearchEnabled,
    writePostSearchEnabled,
    resolvePostIndexBase,
    openPostDatabase,
    getAllPostThreads,
    replaceForumPosts,
    syncPostIndex,
    buildPostResultsBlock,
    findPostInsertionPoint,
    injectPostResults,
    openDatabase,
    getAllThreads,
    getMeta,
    setMeta,
    deleteMeta,
    upsertThreads,
    pruneExpiredThreads,
    validateSharedIndex,
    importSharedIndex,
    decodeIndexBytes,
    resolveSharedIndexUrl,
    refreshSharedIndex,
    syncNewPosts,
    scanPublicForums,
    getSearchPageInfo,
    getSearchRequest,
    saveLastQuery,
    readLastQuery,
    clearLastQuery,
    getPrefilledSearchQuery,
    bindNativeSearchForm,
    buildIndexStatus,
    findInsertionPoint,
    injectLocalResults,
    runSearchPage,
  });

  if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions && process.versions.node) {
    globalThis.__KK_TITLE_SEARCH__ = api;
    return;
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  if (window.top !== window.self) {
    return;
  }
  if (window.location.protocol !== 'https:' || window.location.hostname !== 'kitty-kats.net') {
    return;
  }
  const pageOptions = {
    doc: window.document,
    locationObj: window.location,
    idb: window.indexedDB,
    fetchImpl: window.fetch ? window.fetch.bind(window) : null,
    storage: (() => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    })(),
    sessionStore: (() => {
      try {
        return window.sessionStorage;
      } catch {
        return null;
      }
    })(),
    now: () => Date.now(),
    DOMParserImpl: window.DOMParser,
  };

  bindNativeSearchForm(window.document, pageOptions);

  if (!getSearchPageInfo(window.location)) {
    return;
  }
  if (window.history && 'scrollRestoration' in window.history) {
    try {
      window.history.scrollRestoration = 'manual';
    } catch {
      // Ignore unsupported history settings.
    }
  }

  const urlRequest = getSearchRequest(window.location);
  let initialQuery = urlRequest ? urlRequest.query : '';
  if (initialQuery) {
    clearLastQuery(pageOptions.sessionStore);
  } else {
    const prefilled = getPrefilledSearchQuery(window.document);
    const stored = readLastQuery(pageOptions.sessionStore, pageOptions.now());
    initialQuery = prefilled || stored || '';
  }

  if (initialQuery && tokenizeTitle(initialQuery).length) {
    runSearchPage({ ...pageOptions, queryOverride: initialQuery }).catch((error) => {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[Kitty-Kats Title Search]', error);
      }
    });
  }
})();

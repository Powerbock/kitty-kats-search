import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import { JSDOM } from 'jsdom';
import {
  api,
  FIXED_NOW,
  fixture,
  makeThread,
} from './helpers.js';
import { buildPostIndex, parseArgs as parsePostArgs } from '../tools/build-post-index.mjs';
import { crawlPosts, parseArgs as parseCrawlArgs, threadPageUrl } from '../tools/crawl-posts.mjs';

const THREAD_XML = fixture('thread-posts.html');
const THREAD_ID = '2940000';
const THREAD_SLUG = 'example-thread';
const POSTS = THREAD_XML;
const FIXED_NOW_SEC = Math.floor(FIXED_NOW / 1000);

function jsonResponse(payload, status = 200) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return {
    ok: status >= 200 && status < 300,
    status,
    url: '',
    async json() { return JSON.parse(new TextDecoder().decode(bytes)); },
    async arrayBuffer() { return bytes.buffer; },
  };
}

function binaryResponse(bytes, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: '',
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
  };
}

test('parsePostPage extracts only public post text and ignores quotes, signatures and images', () => {
  const dom = new JSDOM(POSTS, { url: `${api.SITE_ORIGIN}/threads/${THREAD_SLUG}.${THREAD_ID}/` });
  const parsed = api.parsePostPage(dom.window.document, {
    threadId: THREAD_ID,
    currentUrl: `${api.SITE_ORIGIN}/threads/${THREAD_SLUG}.${THREAD_ID}/latest`,
  });
  assert.equal(parsed.posts.length, 2);
  assert.equal(parsed.posts[0].id, '19260001');
  assert.match(parsed.posts[0].text, /Winter Collection/);
  assert.doesNotMatch(parsed.posts[0].text, /Quoted older text|Signature text/);
  assert.equal(parsed.posts[1].id, '19260002');
  assert.match(parsed.posts[1].text, /another searchable phrase/);
  assert.equal(parsed.prevUrl, `${api.SITE_ORIGIN}/threads/${THREAD_SLUG}.${THREAD_ID}/page-2`);
});

test('searchPostThreadsAsync matches the sync search and can be cancelled', async () => {
  const threads = [];
  for (let i = 0; i < 50; i += 1) {
    threads.push({
      id: String(2941000 + i),
      slug: `thread-${i}`,
      title: `Thread ${i}`,
      forumId: i % 2 === 0 ? 15 : 118,
      posts: [{ id: String(1930000 + i), postedAt: FIXED_NOW - (i + 1) * api.DAY_MS, text: `Post ${i} with winter collection words and a phrase` }],
    });
  }
  const sync = api.searchPostThreads(threads, 'winter collection', { now: FIXED_NOW, limit: 20 });
  const asyncResult = await api.searchPostThreadsAsync(threads, 'winter collection', { now: FIXED_NOW, limit: 20, yieldMs: 0 });
  assert.deepEqual(asyncResult.map((m) => m.post.id), sync.map((m) => m.post.id));
  const cancelled = await api.searchPostThreadsAsync(threads, 'winter collection', {
    now: FIXED_NOW,
    yieldMs: 0,
    isCancelled: () => true,
  });
  assert.equal(cancelled, null);
});

test('validatePostIndex enforces public forum, window and text fields', () => {
  const payload = {
    format: api.POST_INDEX_FORMAT,
    version: api.POST_INDEX_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    forumId: 15,
    threads: [
      {
        id: THREAD_ID,
        slug: THREAD_SLUG,
        title: 'Example Thread',
        posts: [
          { id: '19260001', postedAt: FIXED_NOW - api.DAY_MS, text: 'Alpha beta gamma' },
          { id: '19260002', postedAt: FIXED_NOW - 200 * api.DAY_MS, text: 'Too old' },
        ],
      },
    ],
  };
  const validated = api.validatePostIndex(payload, { now: FIXED_NOW });
  assert.ok(validated);
  assert.equal(validated.threads.length, 1);
  assert.equal(validated.threads[0].posts.length, 1);
  assert.equal(validated.threads[0].posts[0].text, 'Alpha beta gamma');
  assert.equal(api.validatePostIndex({ ...payload, forumId: 300 }, { now: FIXED_NOW }), null);
  assert.equal(api.validatePostIndex({ ...payload, format: 'wrong' }, { now: FIXED_NOW }), null);
});

test('searchPostThreads finds words in post text, applies forum filter and supports sorts', () => {
  const threads = [
    {
      id: THREAD_ID,
      slug: THREAD_SLUG,
      title: 'Example Thread',
      forumId: 15,
      posts: [
        { id: '19260001', postedAt: FIXED_NOW - 10 * api.DAY_MS, text: 'This post contains Winter Collection details.' },
        { id: '19260002', postedAt: FIXED_NOW - 2 * api.DAY_MS, text: 'A newer post mentions winter collection again.' },
      ],
    },
    {
      id: '2940001',
      slug: 'other-thread',
      title: 'Other Thread',
      forumId: 118,
      posts: [
        { id: '19260003', postedAt: FIXED_NOW - api.DAY_MS, text: 'Winter collection in another public forum.' },
      ],
    },
  ];
  const matches = api.searchPostThreads(threads, 'winter collection', { now: FIXED_NOW });
  assert.equal(matches.length, 3);
  assert.deepEqual(matches.map((match) => match.post.id), ['19260003', '19260002', '19260001']);
  assert.match(matches[0].excerpt, /Winter collection/);
  assert.match(api.buildPostUrl(matches[0].thread, matches[0].post), /\/post-19260003$/);
  const filtered = api.searchPostThreads(threads, 'winter collection', { now: FIXED_NOW, forumFilter: '15' });
  assert.equal(filtered.length, 2);
  assert.equal(filtered.every((match) => match.thread.forumId === 15), true);
  const relevance = api.searchPostThreads(threads, 'winter collection', { now: FIXED_NOW, sortMode: 'relevance' });
  assert.equal(relevance.length, 3);
});

test('syncPostIndex imports gzip chunks into the separate post IndexedDB and search works', async () => {
  const payload = {
    format: api.POST_INDEX_FORMAT,
    version: api.POST_INDEX_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    forumId: 15,
    threads: [{
      id: THREAD_ID,
      slug: THREAD_SLUG,
      title: 'Example Thread',
      posts: [{ id: '19260001', postedAt: FIXED_NOW - api.DAY_MS, text: 'Hidden searchable phrase in a public post for testing.' }],
    }],
  };
  const chunkGz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const manifest = {
    format: api.POST_MANIFEST_FORMAT,
    version: api.POST_MANIFEST_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    chunks: [{ forumId: 15, file: 'kk-post-index-15.json.gz' }],
  };
  const fetchImpl = async (url) => {
    if (url.endsWith('kk-post-manifest.json')) {
      return jsonResponse(manifest);
    }
    return binaryResponse(chunkGz);
  };
  const idb = new IDBFactory();
  const db = await api.openPostDatabase(idb);
  const result = await api.syncPostIndex(db, {
    baseUrl: 'https://test.example/',
    fetchImpl,
    now: FIXED_NOW,
  });
  assert.equal(result.status, 'imported');
  assert.equal(result.loadedForums, 1);
  assert.equal(result.postCount, 1);
  const threads = await api.getAllPostThreads(db);
  assert.equal(threads.length, 1);
  const matches = api.searchPostThreads(threads.map((row) => row.thread), 'hidden searchable phrase', { now: FIXED_NOW });
  assert.equal(matches.length, 1);
  db.close();
});

test('crawlPosts walks latest and previous pages, stops at cutoff and ignores old posts', async () => {
  const thread = { id: THREAD_ID, slug: THREAD_SLUG, title: 'Example Thread', forumId: 15, startedAt: FIXED_NOW, lastActivityAt: FIXED_NOW };
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.endsWith('/page-2')) {
      return {
        text: POSTS.replace(/19260001/g, '19270001').replace(/2026-12-10T10:00:00\+0000/g, '2025-01-10T10:00:00+0000').replace(/1797328800/g, '1736503200').replace(/ppost-/g, 'ppost-'),
        url,
      };
    }
    return { text: POSTS, url };
  };
  const result = await crawlPosts({
    threads: [thread],
    fetchFn,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
    onProgress: () => {},
  });
  assert.equal(result.errors.length, 0);
  assert.equal(result.requests, 2);
  assert.equal(result.threads.length, 1);
  assert.equal(result.threads[0].posts.length, 2);
  assert.equal(result.threads[0].posts.every((post) => post.postedAt >= FIXED_NOW - 180 * api.DAY_MS), true);
  assert.equal(calls[0], threadPageUrl(thread));
  assert.ok(calls[1].endsWith('/page-2'));
});

test('buildPostIndex splits large forums into thread-batch chunks and sync loads all parts', async () => {
  const crawl = {
    threads: [
      { id: '2940301', slug: 'part-one', title: 'Part One Thread', forumId: 15, posts: [{ id: '19263001', postedAt: FIXED_NOW - api.DAY_MS, text: 'First batch post with a long searchable phrase alpha beta gamma.' }] },
      { id: '2940302', slug: 'part-two', title: 'Part Two Thread', forumId: 15, posts: [{ id: '19263002', postedAt: FIXED_NOW - api.DAY_MS, text: 'Second batch post with another long searchable phrase delta epsilon zeta.' }] },
      { id: '2940303', slug: 'part-three', title: 'Part Three Thread', forumId: 15, posts: [{ id: '19263003', postedAt: FIXED_NOW - api.DAY_MS, text: 'Third batch post with more searchable words eta theta iota.' }] },
    ],
  };
  const built = buildPostIndex(crawl, { now: FIXED_NOW, maxChunkJsonBytes: 300 });
  assert.equal(built.chunks.length > 1, true);
  assert.equal(built.manifest.chunks.length, built.chunks.length);
  assert.equal(built.chunks.every((chunk) => chunk.forumId === 15), true);
  assert.equal(built.chunks.some((chunk) => /part-1\.json\.gz$/.test(chunk.file)), true);
  assert.equal(built.manifest.chunks.every((chunk) => chunk.threadCount > 0 && chunk.postCount > 0), true);

  const manifest = built.manifest;
  const byFile = new Map(built.chunks.map((chunk) => [chunk.file, chunk.gzip]));
  const idb = new IDBFactory();
  const db = await api.openPostDatabase(idb);
  const fetchImpl = async (url) => {
    if (url.endsWith('kk-post-manifest.json')) {
      return jsonResponse(manifest);
    }
    const file = url.split('/').pop();
    const bytes = byFile.get(file);
    return bytes ? binaryResponse(bytes) : { ok: false, status: 404, async arrayBuffer() { return new ArrayBuffer(0); } };
  };
  const result = await api.syncPostIndex(db, { baseUrl: 'https://test.example/', fetchImpl, now: FIXED_NOW, forumFilter: '15' });
  assert.equal(result.status, 'imported');
  assert.equal(result.loadedChunks, built.chunks.length);
  const threads = (await api.getAllPostThreads(db)).map((row) => row.thread);
  assert.equal(threads.length, 3);
  const matches = api.searchPostThreads(threads, 'delta epsilon zeta', { now: FIXED_NOW, forumFilter: '15' });
  assert.equal(matches.length, 1);
  const cached = await api.syncPostIndex(db, { baseUrl: 'https://test.example/', fetchImpl: async (url) => { if (url.endsWith('kk-post-manifest.json')) return jsonResponse(manifest); throw new Error('should use cache'); }, now: FIXED_NOW, forumFilter: '15' });
  assert.equal(cached.status, 'imported');
  assert.equal(cached.skippedCached, built.chunks.length);
  db.close();
});

test('syncPostIndex with a forum filter only loads chunks for that forum', async () => {
  const payload15 = { format: api.POST_INDEX_FORMAT, version: api.POST_INDEX_VERSION, generatedAt: new Date(FIXED_NOW).toISOString(), windowDays: 180, forumId: 15, threads: [{ id: '2940310', slug: 'fifteen', title: 'Fifteen Thread', posts: [{ id: '19263100', postedAt: FIXED_NOW - api.DAY_MS, text: 'Only forum fifteen text word.' }] }] };
  const payload27 = { ...payload15, forumId: 27, threads: [{ id: '2940311', slug: 'twentyseven', title: 'Twentyseven Thread', posts: [{ id: '19263101', postedAt: FIXED_NOW - api.DAY_MS, text: 'Only forum twentyseven text word.' }] }] };
  const gz15 = gzipSync(Buffer.from(JSON.stringify(payload15), 'utf8'));
  const gz27 = gzipSync(Buffer.from(JSON.stringify(payload27), 'utf8'));
  const manifest = { format: api.POST_MANIFEST_FORMAT, version: api.POST_MANIFEST_VERSION, generatedAt: new Date(FIXED_NOW).toISOString(), windowDays: 180, chunks: [{ forumId: 15, file: 'kk-post-index-15.json.gz' }, { forumId: 27, file: 'kk-post-index-27.json.gz' }] };
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    if (url.endsWith('kk-post-manifest.json')) return jsonResponse(manifest);
    if (url.endsWith('kk-post-index-15.json.gz')) return binaryResponse(gz15);
    if (url.endsWith('kk-post-index-27.json.gz')) return binaryResponse(gz27);
    return { ok: false, status: 404, async arrayBuffer() { return new ArrayBuffer(0); } };
  };
  const db = await api.openPostDatabase(new IDBFactory());
  const result = await api.syncPostIndex(db, { baseUrl: 'https://test.example/', fetchImpl, now: FIXED_NOW, forumFilter: '27' });
  assert.equal(result.loadedChunks, 1);
  assert.equal(fetched.some((url) => url.includes('kk-post-index-15')), false);
  const threads = (await api.getAllPostThreads(db)).map((row) => row.thread);
  assert.deepEqual(threads.map((thread) => thread.forumId), [27]);
  db.close();
});


test('crawlPosts marks text-less threads as processed so resume skips them', async () => {
  const thread = { id: THREAD_ID, slug: THREAD_SLUG, title: 'Empty Thread', forumId: 15 };
  const emptyPage = '<!DOCTYPE html><html><body><div class="p-body-pageContent"><article class="message message--post" data-content="post-19269999"><div class="message-content"><div class="message-userContent"><div class="bbWrapper"><img src="x.jpg"></div></div></div></article></div></body></html>';
  const first = await crawlPosts({
    threads: [thread],
    fetchFn: async (url) => ({ text: emptyPage, url }),
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
  });
  assert.equal(first.threads.some((item) => item.id === THREAD_ID && item.posts.length === 0), true);
  let requests = 0;
  const second = await crawlPosts({
    threads: [thread],
    previousThreads: first.threads,
    resume: true,
    fetchFn: async (url) => { requests += 1; return { text: emptyPage, url }; },
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
  });
  assert.equal(requests, 0);
  assert.equal(second.skippedExisting, 1);
});

test('crawlPosts resume skips threads already present with posts', async () => {
  const thread = { id: THREAD_ID, slug: THREAD_SLUG, title: 'Example Thread', forumId: 15 };
  const previous = [{
    ...thread,
    posts: [{ id: '19260001', postedAt: FIXED_NOW - api.DAY_MS, text: 'Already crawled post' }],
  }];
  let calls = 0;
  const result = await crawlPosts({
    threads: [thread, { ...thread, id: '2940999', slug: 'new-thread', title: 'New Thread' }],
    previousThreads: previous,
    resume: true,
    fetchFn: async (url) => { calls += 1; return { text: POSTS, url }; },
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
  });
  assert.equal(result.skippedExisting, 1);
  assert.equal(result.threads.some((item) => item.id === THREAD_ID), true);
  assert.equal(result.threads.some((item) => item.id === '2940999'), true);
  assert.ok(calls >= 1);
});

test('buildPostIndex builds per-forum gzip chunks and manifest with allowlist and cutoff', () => {
  const crawl = {
    threads: [
      {
        id: THREAD_ID,
        slug: THREAD_SLUG,
        title: 'Example Thread',
        forumId: 15,
        posts: [
          { id: '19260001', postedAt: FIXED_NOW - api.DAY_MS, text: 'Recent post text' },
          { id: '19260002', postedAt: FIXED_NOW - 200 * api.DAY_MS, text: 'Old post text' },
        ],
      },
      {
        id: '2940002',
        slug: 'private-thread',
        title: 'Private Thread',
        forumId: 300,
        posts: [{ id: '19260003', postedAt: FIXED_NOW - api.DAY_MS, text: 'Should not be indexed' }],
      },
    ],
  };
  const built = buildPostIndex(crawl, { now: FIXED_NOW });
  assert.equal(built.chunks.length, 1);
  assert.equal(built.chunks[0].forumId, 15);
  assert.equal(built.chunks[0].file, 'kk-post-index-15.json.gz');
  assert.equal(built.manifest.chunks[0].file, 'kk-post-index-15.json.gz');
  const chunkPayload = JSON.parse(built.chunks[0].json);
  assert.equal(chunkPayload.threads[0].posts.length, 1);
  assert.equal(chunkPayload.threads[0].posts[0].id, '19260001');
  assert.equal(built.stats.keptPosts, 1);
});

test('crawler and builder CLI argument validation', () => {
  assert.throws(() => parsePostArgs(['--bogus']), /Unknown argument/);
  assert.throws(() => parseCrawlArgs(['--limit', '0']), /Invalid --limit/);
  assert.throws(() => parseCrawlArgs(['--max-pages-per-thread', '0']), /Invalid --max-pages-per-thread/);
});

test('injects a separate post matches block when post search is enabled', async () => {
  const payload = {
    format: api.POST_INDEX_FORMAT,
    version: api.POST_INDEX_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    forumId: 15,
    threads: [{
      id: THREAD_ID,
      slug: THREAD_SLUG,
      title: 'Example Thread',
      posts: [{ id: '19260001', postedAt: FIXED_NOW - api.DAY_MS, text: 'A hidden searchable phrase inside this post.' }],
    }],
  };
  const chunkGz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const manifest = {
    format: api.POST_MANIFEST_FORMAT,
    version: api.POST_MANIFEST_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    chunks: [{ forumId: 15, file: 'kk-post-index-15.json.gz' }],
  };
  const idb = new IDBFactory();
  const dom = new JSDOM(fixture('search-page.html'), { url: 'https://kitty-kats.net/search/?q=hidden+phrase' });
  const doc = dom.window.document;
  const storage = {
    getItem: (key) => (key === api.POST_SEARCH_ENABLED_STORAGE_KEY ? '1' : key === api.POST_INDEX_BASE_STORAGE_KEY ? 'https://test.example/' : null),
    setItem: () => {},
  };
  const result = await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName: 'kk_ui_post_test',
    storage,
    autoSync: false,
    now: () => FIXED_NOW,
    postSearchEnabled: true,
    postIndexBase: 'https://test.example/',
    fetchImpl: async (url) => (url.endsWith('kk-post-manifest.json') ? jsonResponse(manifest) : binaryResponse(chunkGz)),
  });
  assert.equal(result.status, 'done');
  const block = doc.getElementById(api.POST_RESULTS_ID);
  assert.ok(block);
  assert.match(block.textContent, /Local post matches \(1\)/);
  assert.match(block.textContent, /hidden searchable phrase/i);
  const link = block.querySelector('a');
  assert.ok(link);
  assert.match(link.getAttribute('href'), /\/threads\/example-thread\.2940000\/post-19260001$/);
  assert.equal(doc.querySelectorAll('.modal, .overlay, [role="dialog"]').length, 0);
});


test('opt-in post search toggle starts off, enables post search on click and persists', async () => {
  const payload = {
    format: api.POST_INDEX_FORMAT,
    version: api.POST_INDEX_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    forumId: 15,
    threads: [{
      id: THREAD_ID,
      slug: THREAD_SLUG,
      title: 'Example Thread',
      posts: [{ id: '19260001', postedAt: FIXED_NOW - api.DAY_MS, text: 'Non public indexing hidden searchable phrase in body.' }],
    }],
  };
  const chunkGz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const manifest = {
    format: api.POST_MANIFEST_FORMAT,
    version: api.POST_MANIFEST_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: 180,
    chunks: [{ forumId: 15, file: 'kk-post-index-15.json.gz' }],
  };
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
  };
  const dom = new JSDOM(fixture('search-page.html'), { url: 'https://kitty-kats.net/search/?q=hidden+searchable+phrase' });
  const doc = dom.window.document;
  const idb = new IDBFactory();
  await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName: 'kk_ui_post_toggle',
    storage,
    autoSync: false,
    now: () => FIXED_NOW,
    postIndexBase: 'https://test.example/',
    fetchImpl: async (url) => (url.endsWith('kk-post-manifest.json') ? jsonResponse(manifest) : binaryResponse(chunkGz)),
  });
  assert.equal(doc.getElementById(api.POST_RESULTS_ID), null);
  const toggle = doc.querySelector('[data-post-search]');
  assert.ok(toggle);
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.match(toggle.textContent, /Post text: Off/);
  toggle.click();
  const block = await new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const current = doc.getElementById(api.POST_RESULTS_ID);
      if (current && /Local post matches \(1\)/.test(current.textContent)) {
        clearInterval(timer);
        resolve(current);
      } else if (Date.now() - started > 1500) {
        clearInterval(timer);
        reject(new Error('Post search did not render after opt-in'));
      }
    }, 10);
  });
  assert.ok(block);
  assert.equal(api.readPostSearchEnabled(storage), true);
  assert.equal(doc.querySelector('[data-post-search]').getAttribute('aria-pressed'), 'true');
  assert.match(block.textContent, /hidden searchable phrase/i);
  doc.querySelector('[data-post-search]').click();
  assert.equal(api.readPostSearchEnabled(storage), false);
  assert.equal(doc.getElementById(api.POST_RESULTS_ID), null);
});


test('clicking a local result saves return state and restores scroll position on back', async () => {
  const idb = new IDBFactory();
  const sessionMap = new Map();
  const sessionStore = {
    getItem: (key) => (sessionMap.has(key) ? sessionMap.get(key) : null),
    setItem: (key, value) => { sessionMap.set(key, String(value)); },
    removeItem: (key) => { sessionMap.delete(key); },
  };
  const thread = makeThread({ id: '2940500', slug: 'scroll-target', title: 'Scroll Target', forumId: 15 });
  const seedDb = await api.openDatabase(idb, 'kk_scroll_test');
  await api.upsertThreads(seedDb, [thread]);
  seedDb.close();

  const url = 'https://kitty-kats.net/search/?q=scroll+target';
  const firstDom = new JSDOM(fixture('search-page.html'), { url });
  await api.runSearchPage({
    doc: firstDom.window.document,
    locationObj: firstDom.window.location,
    idb,
    dbName: 'kk_scroll_test',
    sessionStore,
    autoSync: false,
    now: () => FIXED_NOW,
  });
  const firstLink = firstDom.window.document.querySelector('.kk-title-search__item a');
  assert.ok(firstLink);
  const targetHref = firstLink.getAttribute('href');
  firstLink.dispatchEvent(new firstDom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const saved = api.readReturnState(sessionStore, FIXED_NOW);
  assert.ok(saved);
  assert.equal(saved.href, targetHref);
  assert.equal(saved.listUrl, url);

  const secondDom = new JSDOM(fixture('search-page.html'), { url });
  const scrolled = [];
  secondDom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoViewSpy() {
    scrolled.push(this.getAttribute('href'));
  };
  await api.runSearchPage({
    doc: secondDom.window.document,
    locationObj: secondDom.window.location,
    idb,
    dbName: 'kk_scroll_test',
    sessionStore,
    autoSync: false,
    now: () => FIXED_NOW,
  });
  assert.deepEqual(scrolled, [targetHref]);
  assert.equal(api.readReturnState(sessionStore, FIXED_NOW), null);
});

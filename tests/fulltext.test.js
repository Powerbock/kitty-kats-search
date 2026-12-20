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

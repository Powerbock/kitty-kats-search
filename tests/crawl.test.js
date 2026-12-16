import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  fixture,
  makeThread,
} from './helpers.js';
import {
  PUBLIC_FORUM_SLUGS,
  crawlRssIndex,
  forumFeedUrls,
  mergeThreads,
  parseArgs,
  runCli,
} from '../tools/crawl-index.mjs';

function textResponse(text, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: '',
    async text() {
      return text;
    },
  };
}

const GLOBAL_XML = fixture('rss-global.xml');
const FORUM_XML = fixture('rss-forum15.xml');

test('PUBLIC_FORUM_SLUGS covers every allowlisted public forum and excludes Members Only', () => {
  const allowedIds = Object.keys(api.PUBLIC_FORUMS).map(Number).sort((a, b) => a - b);
  const slugIds = Object.keys(PUBLIC_FORUM_SLUGS).map(Number).sort((a, b) => a - b);
  assert.deepEqual(slugIds, allowedIds);
  assert.equal(Object.prototype.hasOwnProperty.call(PUBLIC_FORUM_SLUGS, 300), false);
});

test('forumFeedUrls builds the latest-activity and post-date RSS URLs', () => {
  const urls = forumFeedUrls(15);
  assert.deepEqual(urls, [
    'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/index.rss',
    'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/index.rss?order=post_date',
  ]);
  assert.throws(() => forumFeedUrls(300), /Missing public forum slug/);
});

test('mergeThreads keeps the newest copy of each thread id', () => {
  const old = makeThread({ id: '2940001', title: 'Old Copy', lastActivityAt: FIXED_NOW - 3 * api.DAY_MS });
  const fresh = makeThread({ id: '2940001', title: 'New Copy', lastActivityAt: FIXED_NOW - api.DAY_MS });
  const merged = mergeThreads([old], [fresh]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, 'New Copy');
});

test('mergeThreads preserves the earlier start date and prefix from a fuller record', () => {
  const htmlRecord = makeThread({
    id: '2940003',
    slug: 'news-set',
    title: 'Old Title',
    prefix: 'MPL Studios',
    author: 'Allin',
    startedAt: FIXED_NOW - 10 * api.DAY_MS,
    lastActivityAt: FIXED_NOW - 2 * api.DAY_MS,
  });
  const rssRecord = makeThread({
    id: '2940003',
    slug: 'news-set',
    title: 'New Title',
    prefix: '',
    author: '',
    startedAt: FIXED_NOW - api.DAY_MS,
    lastActivityAt: FIXED_NOW - 60 * 60 * 1000,
  });
  const [merged] = mergeThreads([htmlRecord], [rssRecord]);
  assert.equal(merged.title, 'New Title');
  assert.equal(merged.lastActivityAt, rssRecord.lastActivityAt);
  assert.equal(merged.startedAt, htmlRecord.startedAt);
  assert.equal(merged.prefix, 'MPL Studios');
  assert.equal(merged.author, 'Allin');
});

test('crawlRssIndex globalOnly fetches only the two global feeds', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return textResponse(GLOBAL_XML);
  };
  const result = await crawlRssIndex({
    fetchImpl,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15], 118: api.PUBLIC_FORUMS[118] },
    forumSlugs: { 15: PUBLIC_FORUM_SLUGS[15], 118: PUBLIC_FORUM_SLUGS[118] },
    globalOnly: true,
  });
  assert.equal(result.requests, 2);
  assert.deepEqual(calls, [
    'https://kitty-kats.net/forums/-/index.rss',
    'https://kitty-kats.net/forums/-/index.rss?order=post_date',
  ]);
  assert.equal(result.forumsScanned, 0);
  assert.equal(result.threads.some((thread) => thread.id === REGRESSION_ID), true);
});

test('crawlRssIndex fetches the global and both per-forum feeds and merges previous threads', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('/forums/-/index.rss')) {
      return textResponse(GLOBAL_XML);
    }
    return textResponse(FORUM_XML);
  };
  const previous = [makeThread({ id: '2940002', slug: 'previous-thread', title: 'Previous Thread', lastActivityAt: FIXED_NOW - 2 * api.DAY_MS })];

  const result = await crawlRssIndex({
    fetchImpl,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15], 118: api.PUBLIC_FORUMS[118] },
    forumSlugs: { 15: PUBLIC_FORUM_SLUGS[15], 118: PUBLIC_FORUM_SLUGS[118] },
    previousThreads: previous,
  });

  assert.equal(result.stopped, false);
  assert.deepEqual(result.errors, []);
  assert.equal(result.forumsScanned, 2);
  assert.equal(result.requests, 6);
  assert.equal(calls.length, 6);
  assert.equal(calls[0], 'https://kitty-kats.net/forums/-/index.rss');
  assert.equal(calls[1], 'https://kitty-kats.net/forums/-/index.rss?order=post_date');
  assert.ok(calls.some((url) => url.includes('/forums/amateur-movies.118/index.rss?order=post_date')));
  assert.equal(result.threads.some((thread) => thread.id === REGRESSION_ID), true);
  assert.equal(result.threads.some((thread) => thread.id === '2940002'), true);
  assert.equal(result.threads.some((thread) => thread.id === '2938000'), false);
});

test('crawlRssIndex stops on a Cloudflare block and keeps partial results', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('/forums/-/index.rss')) {
      return textResponse('<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head></html>');
    }
    return textResponse(FORUM_XML);
  };
  const result = await crawlRssIndex({
    fetchImpl,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15], 118: api.PUBLIC_FORUMS[118] },
    forumSlugs: { 15: PUBLIC_FORUM_SLUGS[15], 118: PUBLIC_FORUM_SLUGS[118] },
  });
  assert.equal(result.stopped, true);
  assert.equal(result.errors[0].code, 'challenge');
  assert.equal(result.requests, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(result.threads, []);
});

test('crawlRssIndex records HTTP failures without crashing', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/forums/-/index.rss')) {
      return textResponse(GLOBAL_XML);
    }
    return textResponse('not found', 404);
  };
  const result = await crawlRssIndex({
    fetchImpl,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
    forumSlugs: { 15: PUBLIC_FORUM_SLUGS[15] },
  });
  assert.equal(result.stopped, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'http-404');
  assert.equal(result.threads.some((thread) => thread.id === REGRESSION_ID), true);
});

test('crawl CLI parses options, writes an export and validates arguments', async () => {
  assert.throws(() => parseArgs(['--delay-ms', 'abc']), /Invalid --delay-ms/);
  assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'kk-crawl-'));
  try {
    const output = path.join(dir, 'crawl.json');
    let stdout = '';
    let stderr = '';
    const fetchImpl = async (url) => (url.includes('/forums/-/index.rss')
      ? textResponse(GLOBAL_XML)
      : textResponse(FORUM_XML));

    const code = await runCli(['--output', output, '--delay-ms', '0', '--now', new Date(FIXED_NOW).toISOString()], {
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
      fetchImpl,
      sleep: async () => {},
    });
    assert.equal(code, 0);
    assert.match(stdout, /threads stored/);
    assert.equal(stderr, '');
    const payload = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(payload.windowDays, 180);
    assert.equal(payload.threads.some((thread) => thread.id === REGRESSION_ID), true);
    assert.equal(payload.threads.some((thread) => thread.id === '2938000'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  REGRESSION_URL,
  fixture,
  makeThread,
} from './helpers.js';
import { PUBLIC_FORUM_SLUGS } from '../tools/crawl-index.mjs';
import {
  CrawlError,
  buildProxyUrlFromLines,
  crawlHtmlBackfill,
  parseArgs,
  runCli,
} from '../tools/crawl-html.mjs';

const PAGE1 = fixture('forum-thread-list.html');
const PAGE2 = fixture('forum-thread-list-page2.html');

function htmlResponse(text, url) {
  return { text, url, status: 200 };
}

test('buildProxyUrlFromLines parses host:port, username and password without exposing them in URLs', () => {
  const url = buildProxyUrlFromLines('proxy.example:1080\nuser+1\np@ss:word\n');
  assert.equal(url, 'socks5h://user%2B1:p%40ss%3Aword@proxy.example:1080');
  assert.throws(() => buildProxyUrlFromLines('only-one-line'), /host:port/);
  assert.throws(() => buildProxyUrlFromLines('bad-host\nuser\npass'), /invalid/);
});

test('crawlHtmlBackfill paginates until the 180-day cutoff and keeps only public in-window threads', async () => {
  const calls = [];
  const checkpoints = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.endsWith('/page-2')) {
      return htmlResponse(PAGE2, url);
    }
    return htmlResponse(PAGE1, url);
  };
  const result = await crawlHtmlBackfill({
    fetchFn,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
    forumSlugs: { 15: PUBLIC_FORUM_SLUGS[15] },
    onCheckpoint: (threads) => { checkpoints.push(threads.length); },
  });

  assert.equal(result.stopped, false);
  assert.deepEqual(result.errors, []);
  assert.equal(result.requests, 2);
  assert.equal(result.pagesCrawled, 2);
  assert.deepEqual(result.forumsCompleted, [15]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/');
  assert.equal(calls[1], 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/page-2');
  assert.equal(result.threads.some((thread) => thread.id === REGRESSION_ID), true);
  assert.equal(result.threads.some((thread) => thread.id === '2900001'), false);
  assert.equal(result.threads.some((thread) => thread.id === '2900002'), false);
  const stefani = result.threads.find((thread) => thread.id === REGRESSION_ID);
  assert.equal(api.buildThreadUrl(stefani), REGRESSION_URL);
  assert.equal(stefani.prefix, 'MPL Studios');
  assert.ok(checkpoints.length >= 1);
});

test('crawlHtmlBackfill keeps previous records and stops on a Cloudflare block', async () => {
  const previous = [makeThread({ id: '2941000', slug: 'previous-thread', title: 'Previous Thread' })];
  const fetchFn = async () => {
    throw new CrawlError('challenge', 'Cloudflare/HTTP block');
  };
  const result = await crawlHtmlBackfill({
    fetchFn,
    now: FIXED_NOW,
    delayMs: 0,
    sleep: async () => {},
    allowedForums: { 15: api.PUBLIC_FORUMS[15] },
    forumSlugs: { 15: PUBLIC_FORUM_SLUGS[15] },
    previousThreads: previous,
  });
  assert.equal(result.stopped, true);
  assert.equal(result.errors[0].code, 'challenge');
  assert.equal(result.threads.some((thread) => thread.id === '2941000'), true);
  assert.equal(result.requests, 1);
});

test('crawl-html CLI parses options, writes an export and validates arguments', async () => {
  assert.throws(() => parseArgs(['--max-pages', '0']), /Invalid --max-pages/);
  assert.throws(() => parseArgs(['--start-page', '0']), /Invalid --start-page/);
  assert.equal(parseArgs(['--start-page', '92']).startPage, 92);
  assert.throws(() => parseArgs(['--forum-ids', 'nope']), /Invalid --forum-ids/);
  assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'kk-html-crawl-'));
  try {
    const output = path.join(dir, 'crawl.json');
    let stdout = '';
    let stderr = '';
    const fetchFn = async (url) => (url.endsWith('/page-2')
      ? htmlResponse(PAGE2, url)
      : htmlResponse(PAGE1, url));
    const code = await runCli([
      '--output', output,
      '--delay-ms', '0',
      '--forum-ids', '15',
      '--now', new Date(FIXED_NOW).toISOString(),
    ], {
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
      fetchFn,
      sleep: async () => {},
    });
    assert.equal(code, 0);
    assert.match(stdout, /threads stored/);
    assert.equal(stderr, '');
    const payload = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(payload.windowDays, 180);
    assert.equal(payload.threads.some((thread) => thread.id === REGRESSION_ID), true);
    assert.equal(payload.threads.some((thread) => thread.id === '2900002'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

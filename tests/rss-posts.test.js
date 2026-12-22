import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  api,
  FIXED_NOW,
  fixture,
} from './helpers.js';
import { buildPostIndex } from '../tools/build-post-index.mjs';
import {
  mergeRssPosts,
  parseArgs,
  parseRssPosts,
  runCli,
  updatePostsFromRss,
} from '../tools/update-posts-rss.mjs';

const RSS_POSTS = fixture('rss-posts.xml');
const NOW = Date.parse('2026-12-22T10:00:00Z');

function textResponse(text, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return text; },
  };
}

test('parseRssPosts extracts only public post text, ignores quotes/signatures/images and Members Only', () => {
  const items = parseRssPosts(RSS_POSTS, { now: new Date(NOW) });
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.thread.id, '2942000');
  assert.equal(item.thread.slug, 'example-rss-post-thread');
  assert.equal(item.thread.title, 'Example RSS Post Thread');
  assert.equal(item.thread.forumId, 15);
  assert.match(item.post.text, /Latest public RSS text for testing\./);
  assert.doesNotMatch(item.post.text, /Quoted RSS text|RSS signature|image\.jpg/);
  assert.equal(item.post.source, 'rss');
  assert.equal(item.post.url, 'https://kitty-kats.net/threads/example-rss-post-thread.2942000/latest');
  assert.match(item.post.id, /^rss-2942000-[0-9a-f]{8}$/);
});

test('mergeRssPosts preserves HTML posts, replaces previous RSS post and prunes expired posts', () => {
  const previous = [
    {
      id: '2942000',
      slug: 'example-rss-post-thread',
      title: 'Old RSS Title',
      forumId: 15,
      posts: [
        { id: '19260001', postedAt: NOW - api.DAY_MS, text: 'HTML crawled post kept forever in window' },
        { id: 'rss-2942000-00000000', postedAt: NOW - 2 * api.DAY_MS, text: 'Old RSS post removed', source: 'rss' },
        { id: '19260002', postedAt: NOW - 200 * api.DAY_MS, text: 'Expired post pruned' },
      ],
    },
  ];
  const items = parseRssPosts(RSS_POSTS, { now: new Date(NOW) });
  const merged = mergeRssPosts(previous, items, { now: new Date(NOW) });
  assert.equal(merged.threads.length, 1);
  const [thread] = merged.threads;
  assert.equal(thread.title, 'Example RSS Post Thread');
  assert.equal(thread.posts.some((post) => post.id === '19260001'), true);
  assert.equal(thread.posts.some((post) => post.id === '19260002'), false);
  assert.equal(thread.posts.some((post) => post.id === 'rss-2942000-00000000'), false);
  assert.equal(thread.posts.some((post) => post.source === 'rss' && post.text.includes('Latest public RSS text')), true);
  assert.equal(merged.stats.addedPosts, 1);
  assert.equal(merged.stats.replacedRssPosts, 1);
  assert.equal(merged.stats.prunedPosts, 1);

  const again = mergeRssPosts(merged.threads, items, { now: new Date(NOW) });
  assert.equal(again.stats.addedPosts, 1);
  assert.equal(again.threads[0].posts.filter((post) => post.source === 'rss').length, 1);
});

test('RSS posts pass validation, keep their fallback URL and survive the post index build', () => {
  const items = parseRssPosts(RSS_POSTS, { now: new Date(NOW) });
  const merged = mergeRssPosts([], items, { now: new Date(NOW) });
  const payload = {
    format: api.POST_INDEX_FORMAT,
    version: api.POST_INDEX_VERSION,
    generatedAt: new Date(NOW).toISOString(),
    windowDays: 180,
    forumId: 15,
    threads: merged.threads,
  };
  const validated = api.validatePostIndex(payload, { now: NOW });
  assert.ok(validated);
  const post = validated.threads[0].posts[0];
  assert.equal(post.source, 'rss');
  assert.equal(api.buildPostUrl(validated.threads[0], post), 'https://kitty-kats.net/threads/example-rss-post-thread.2942000/latest');

  const built = buildPostIndex({ threads: merged.threads }, { now: new Date(NOW) });
  assert.equal(built.chunks.length, 1);
  const chunk = JSON.parse(built.chunks[0].json);
  assert.equal(chunk.threads[0].posts[0].url, 'https://kitty-kats.net/threads/example-rss-post-thread.2942000/latest');
  assert.equal(chunk.threads[0].posts[0].source, 'rss');

  const matches = api.searchPostThreads(validated.threads, 'rss text', { now: NOW, forumFilter: '15' });
  assert.equal(matches.length, 1);
  assert.equal(api.buildPostUrl(matches[0].thread, matches[0].post), 'https://kitty-kats.net/threads/example-rss-post-thread.2942000/latest');
});

test('updatePostsFromRss fetches both global feeds, tolerates a blocked feed and CLI writes output', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('order=post_date')) {
      return textResponse('<html>Attention Required! Cloudflare</html>', 403);
    }
    return textResponse(RSS_POSTS);
  };
  const result = await updatePostsFromRss({
    previousThreads: [],
    fetchImpl,
    now: new Date(NOW),
    delayMs: 0,
    sleep: async () => {},
  });
  assert.equal(result.requests, 2);
  assert.equal(calls.length, 2);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'challenge');
  assert.equal(result.threads.length, 1);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'kk-rss-posts-'));
  try {
    const input = path.join(dir, 'input.json');
    const output = path.join(dir, 'output.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(input, JSON.stringify({ threads: [] }), 'utf8');
    let stdout = '';
    let stderr = '';
    const code = await runCli(['--input', input, '--output', output, '--delay-ms', '0', '--now', new Date(NOW).toISOString()], {
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
      fetchImpl: async () => textResponse(RSS_POSTS),
      sleep: async () => {},
    });
    assert.equal(code, 0);
    assert.match(stdout, /RSS post update: 2 item\(s\)/);
    assert.equal(stderr, '');
    const payload = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(payload.windowDays, 180);
    assert.equal(payload.threads[0].posts[0].url, 'https://kitty-kats.net/threads/example-rss-post-thread.2942000/latest');
    assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

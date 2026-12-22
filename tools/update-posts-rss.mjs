#!/usr/bin/env node

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import '../kitty-kats-title-search.user.js';

const api = globalThis.__KK_TITLE_SEARCH__;
if (!api) {
  throw new Error('Could not load the userscript API');
}

const DEFAULT_INPUT = path.join('exports', 'posts-crawl-all.json');
const DEFAULT_OUTPUT = path.join('exports', 'posts-crawl-all.json');
const DEFAULT_DELAY_MS = 1000;
const GLOBAL_FEEDS = [
  `${api.SITE_ORIGIN}/forums/-/index.rss`,
  `${api.SITE_ORIGIN}/forums/-/index.rss?order=post_date`,
];
const POST_MAX_TEXT_LENGTH = 50000;

class CliError extends Error {}

const USAGE = `Usage:
  node tools/update-posts-rss.mjs [options]

Updates newest public post texts from the global public RSS feeds. Only text
is stored (no images, quotes or signatures); existing HTML-crawled posts are
kept and the newest RSS post per thread is refreshed.

Options:
  --input <file>     Existing merged post crawl (default: ${DEFAULT_INPUT})
  --output <file>    Output file (default: ${DEFAULT_OUTPUT})
  --delay-ms <ms>    Delay between RSS requests (default: ${DEFAULT_DELAY_MS})
  --now <date>       Override update time (ISO date)
  --help             Show this help
`;

export function parseArgs(argv) {
  const options = {
    input: DEFAULT_INPUT,
    output: DEFAULT_OUTPUT,
    delayMs: DEFAULT_DELAY_MS,
    now: new Date(),
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--input' || arg === '--output' || arg === '--delay-ms' || arg === '--now') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new CliError(`Missing value for ${arg}`);
      }
      index += 1;
      if (arg === '--input') {
        options.input = value;
      } else if (arg === '--output') {
        options.output = value;
      } else if (arg === '--delay-ms') {
        const delayMs = Number(value);
        if (!Number.isFinite(delayMs) || delayMs < 0) {
          throw new CliError(`Invalid --delay-ms value: ${value}`);
        }
        options.delayMs = delayMs;
      } else {
        const parsed = new Date(value);
        if (!Number.isFinite(parsed.getTime())) {
          throw new CliError(`Invalid --now date: ${value}`);
        }
        options.now = parsed;
      }
    } else {
      throw new CliError(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collapse(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function hashString(value) {
  let hash = 2166136261 >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function extractContentText(html) {
  if (!html) {
    return '';
  }
  try {
    const document = new JSDOM('').window.document;
    const container = document.createElement('div');
    container.innerHTML = html;
    for (const ignored of Array.from(container.querySelectorAll('.bbCodeQuote, .message-signature, .signature, script, style, img, svg, oembed, video, iframe'))) {
      ignored.remove();
    }
    const text = collapse(container.textContent);
    return text.slice(0, POST_MAX_TEXT_LENGTH);
  } catch {
    return '';
  }
}

function childByNames(element, names) {
  for (const child of Array.from(element.children || [])) {
    if (names.includes(child.localName) || names.includes(child.tagName) || names.includes(child.nodeName)) {
      return child;
    }
  }
  return null;
}

function parseForumIdFromUrl(domain) {
  try {
    const url = new URL(domain, `${api.SITE_ORIGIN}/`);
    if (url.origin !== api.SITE_ORIGIN) {
      return null;
    }
    const match = /^\/forums\/(?:[^/]+\.)?([1-9]\d{0,14})\/?$/.exec(url.pathname);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

export function parseRssPosts(xmlText, {
  allowedForums = api.PUBLIC_FORUMS,
  now = new Date(),
  windowDays = api.WINDOW_DAYS,
} = {}) {
  if (typeof xmlText !== 'string' || !xmlText.trim()) {
    return [];
  }
  let doc;
  try {
    doc = new JSDOM(xmlText, { contentType: 'text/xml' }).window.document;
  } catch {
    return [];
  }
  if (doc.getElementsByTagName('parsererror').length) {
    return [];
  }
  const cutoff = api.windowCutoff(new Date(now).getTime(), windowDays);
  const items = [];
  for (const item of Array.from(doc.getElementsByTagName('item'))) {
    const title = collapse(childByNames(item, ['title'])?.textContent);
    const link = collapse(childByNames(item, ['link'])?.textContent);
    const threadPath = api.parseThreadUrl(link);
    if (!title || !threadPath) {
      continue;
    }
    const postedAt = Date.parse(collapse(childByNames(item, ['pubDate'])?.textContent));
    if (!Number.isFinite(postedAt) || postedAt < cutoff) {
      continue;
    }
    const category = childByNames(item, ['category']);
    const forumId = parseForumIdFromUrl(category && category.getAttribute('domain'));
    if (!forumId || !Object.prototype.hasOwnProperty.call(allowedForums, String(forumId))) {
      continue;
    }
    const normalizedThread = api.normalizeThreadRecord({
      id: threadPath.id,
      slug: threadPath.slug,
      title,
      startedAt: postedAt,
      lastActivityAt: postedAt,
      forumId,
    }, { allowedForums });
    if (!normalizedThread) {
      continue;
    }
    const encoded = childByNames(item, ['encoded', 'content:encoded']);
    const text = extractContentText(encoded ? encoded.textContent : '');
    if (!text) {
      continue;
    }
    const slugPart = normalizedThread.slug ? `${encodeURIComponent(normalizedThread.slug)}.` : '';
    const postUrl = `${api.SITE_ORIGIN}/threads/${slugPart}${normalizedThread.id}/latest`;
    const postId = `rss-${normalizedThread.id}-${hashString(`${postedAt}\u0000${text}`)}`;
    items.push({
      thread: {
        id: normalizedThread.id,
        slug: normalizedThread.slug,
        title: normalizedThread.title,
        forumId: normalizedThread.forumId,
      },
      post: {
        id: postId,
        postedAt,
        text,
        url: postUrl,
        source: 'rss',
      },
    });
  }
  return items;
}

function normalizePreviousPost(rawPost) {
  if (!rawPost || typeof rawPost !== 'object') {
    return null;
  }
  const id = String(rawPost.id == null ? '' : rawPost.id);
  const postedAt = Number(rawPost.postedAt);
  const text = collapse(rawPost.text).slice(0, POST_MAX_TEXT_LENGTH);
  if (!api.isValidPostId(id) || !Number.isFinite(postedAt) || !text) {
    return null;
  }
  const post = { id, postedAt, text };
  const url = api.normalizePostUrl(rawPost.url);
  if (url) {
    post.url = url;
  }
  if (rawPost.source === 'rss' || id.startsWith('rss-')) {
    post.source = 'rss';
  }
  return post;
}

export function mergeRssPosts(previousThreads, items, {
  now = new Date(),
  windowDays = api.WINDOW_DAYS,
  allowedForums = api.PUBLIC_FORUMS,
} = {}) {
  const cutoff = api.windowCutoff(new Date(now).getTime(), windowDays);
  const threads = new Map();
  const stats = {
    previousThreads: Array.isArray(previousThreads) ? previousThreads.length : 0,
    items: Array.isArray(items) ? items.length : 0,
    updatedThreads: 0,
    addedPosts: 0,
    replacedRssPosts: 0,
    skippedDuplicates: 0,
    prunedPosts: 0,
  };
  for (const rawThread of Array.isArray(previousThreads) ? previousThreads : []) {
    if (!rawThread) {
      continue;
    }
    const id = String(rawThread.id == null ? '' : rawThread.id);
    const slug = typeof rawThread.slug === 'string' ? rawThread.slug : '';
    const title = collapse(rawThread.title);
    const forumId = Number(rawThread.forumId);
    if (!/^[1-9]\d{0,14}$/.test(id) || !api.normalizeThreadRecord({
      id, slug, title, startedAt: Date.now(), lastActivityAt: Date.now(), forumId,
    }, { allowedForums })) {
      continue;
    }
    const posts = [];
    for (const rawPost of Array.isArray(rawThread.posts) ? rawThread.posts : []) {
      const post = normalizePreviousPost(rawPost);
      if (!post) {
        continue;
      }
      if (post.postedAt < cutoff) {
        stats.prunedPosts += 1;
        continue;
      }
      posts.push(post);
    }
    threads.set(id, { id, slug, title, forumId, posts });
  }

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.thread || !item.post) {
      continue;
    }
    const threadId = String(item.thread.id || '');
    let thread = threads.get(threadId);
    if (!thread) {
      const slug = typeof item.thread.slug === 'string' ? item.thread.slug : '';
      const title = collapse(item.thread.title);
      const forumId = Number(item.thread.forumId);
      if (!/^[1-9]\d{0,14}$/.test(threadId) || !Object.prototype.hasOwnProperty.call(allowedForums, String(forumId))
        || !api.normalizeThreadRecord({ id: threadId, slug, title, startedAt: Date.now(), lastActivityAt: Date.now(), forumId }, { allowedForums })) {
        continue;
      }
      thread = { id: threadId, slug, title, forumId, posts: [] };
      threads.set(threadId, thread);
    } else {
      if (item.thread.title) {
        thread.title = collapse(item.thread.title);
      }
      if (item.thread.slug) {
        thread.slug = item.thread.slug;
      }
      thread.forumId = Number(item.thread.forumId) || thread.forumId;
    }
    const newPost = normalizePreviousPost(item.post);
    if (!newPost || newPost.postedAt < cutoff) {
      continue;
    }
    const before = thread.posts.length;
    thread.posts = thread.posts.filter((post) => {
      if (post.source === 'rss' || String(post.id).startsWith('rss-')) {
        stats.replacedRssPosts += 1;
        return false;
      }
      return true;
    });
    const normalizedNew = api.normalizeText(newPost.text);
    const duplicate = thread.posts.some((post) => api.normalizeText(post.text) === normalizedNew);
    if (duplicate) {
      stats.skippedDuplicates += 1;
    } else {
      thread.posts.push(newPost);
      stats.addedPosts += 1;
    }
    if (thread.posts.length !== before || !duplicate) {
      stats.updatedThreads += 1;
    }
  }

  const merged = [...threads.values()]
    .filter((thread) => thread.posts.length > 0)
    .map((thread) => ({
      ...thread,
      posts: thread.posts.slice().sort((left, right) => left.postedAt - right.postedAt || String(left.id).localeCompare(String(right.id))),
    }))
    .sort((left, right) => Number(left.id) - Number(right.id));
  return { threads: merged, stats };
}

function isBlockedBody(text) {
  return /Attention Required!|Just a moment|Sorry, you have been blocked/i.test(String(text || '').slice(0, 8000));
}

export async function updatePostsFromRss({
  previousThreads = [],
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  now = new Date(),
  delayMs = DEFAULT_DELAY_MS,
  sleep = defaultSleep,
  allowedForums = api.PUBLIC_FORUMS,
  feeds = GLOBAL_FEEDS,
  onProgress = null,
} = {}) {
  const items = [];
  const errors = [];
  let requests = 0;
  for (const url of feeds) {
    if (requests > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    requests += 1;
    if (typeof fetchImpl !== 'function') {
      errors.push({ url, code: 'network' });
      continue;
    }
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.8',
        },
      });
      if (!response || !response.ok) {
        const status = response && response.status ? response.status : 0;
        errors.push({ url, code: status === 403 || status === 429 || status === 503 ? 'challenge' : `http-${status}` });
        continue;
      }
      const text = await response.text();
      if (isBlockedBody(text)) {
        errors.push({ url, code: 'challenge' });
        continue;
      }
      const parsed = parseRssPosts(text, { allowedForums, now });
      items.push(...parsed);
      if (typeof onProgress === 'function') {
        try {
          await onProgress({ url, parsed: parsed.length });
        } catch {
          // Ignore progress errors.
        }
      }
    } catch {
      errors.push({ url, code: 'network' });
    }
  }
  const merged = mergeRssPosts(previousThreads, items, { now, allowedForums });
  return {
    crawledAt: new Date(now).toISOString(),
    requests,
    errors,
    items: items.length,
    ...merged,
  };
}

async function readPrevious(filePath) {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed && Array.isArray(parsed.threads)) {
      return parsed.threads;
    }
    throw new CliError(`Input must contain a threads array: ${filePath}`);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return [];
    }
    if (error instanceof CliError) {
      throw error;
    }
    throw new CliError(`Could not read ${filePath}: ${error.message}`);
  }
}

export async function runCli(argv, {
  stdout = process.stdout,
  stderr = process.stderr,
  fetchImpl,
  sleep,
  env = process.env,
} = {}) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  if (options.help) {
    stdout.write(USAGE);
    return 0;
  }
  let previousThreads;
  try {
    previousThreads = await readPrevious(options.input);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  const result = await updatePostsFromRss({
    previousThreads,
    fetchImpl: fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null),
    now: options.now,
    delayMs: options.delayMs,
    sleep,
  });
  if (result.errors.length === GLOBAL_FEEDS.length) {
    stderr.write(`All RSS feeds failed: ${result.errors.map((item) => item.code).join(', ')}\n`);
    return 1;
  }
  const payload = {
    crawledAt: result.crawledAt,
    windowDays: api.WINDOW_DAYS,
    threads: result.threads,
  };
  try {
    await mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
    const tempPath = `${options.output}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(payload)}\n`, 'utf8');
    await rename(tempPath, options.output);
  } catch (error) {
    stderr.write(`Could not write ${options.output}: ${error.message}\n`);
    return 1;
  }
  stdout.write(`RSS post update: ${result.items} item(s), ${result.stats.addedPosts} new post(s), ${result.stats.replacedRssPosts} old RSS post(s) replaced, ${result.stats.skippedDuplicates} duplicate(s), ${result.threads.length} thread(s) total\n`);
  if (result.errors.length) {
    stderr.write(`Warnings: ${result.errors.length} feed request(s) failed (${result.errors.map((item) => item.code).join(', ')})\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}

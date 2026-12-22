#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import '../kitty-kats-title-search.user.js';
import { CliError, PUBLIC_FORUM_SLUGS } from './crawl-index.mjs';
import { CrawlError, createSocksFetcher, directFetchHtml, resolveProxyUrl } from './crawl-html.mjs';

const api = globalThis.__KK_TITLE_SEARCH__;
if (!api) {
  throw new Error('Could not load the userscript API');
}

const DEFAULT_DELAY_MS = 1000;
const DEFAULT_MAX_PAGES = 50;

const USAGE = `Usage:
  node tools/crawl-posts.mjs --input <threads.json> [options]

Fetches public thread pages for already known public threads and extracts only
public post text needed for searching. Intended for internal testing only until
the board administration approves post-content indexing.

Options:
  --input <file>                 Thread list export (e.g. exports/crawl.json)
  --output <file>                Post crawl output (default: exports/posts-crawl.json)
  --forum-ids <ids>              Comma-separated allowlisted forum ids
  --thread-ids <ids>             Comma-separated thread ids
  --limit <n>                    Maximum number of threads this run
  --resume                       Skip threads already present in --output
  --max-pages-per-thread <n>     Safety limit while walking backwards (default: ${DEFAULT_MAX_PAGES})
  --delay-ms <ms>                Delay between page requests (default: ${DEFAULT_DELAY_MS})
  --socks5-file <file>           SOCKS5 file: host:port, username, password
  --proxy <url>                  SOCKS5 URL (or KK_SOCKS5_PROXY / SOCKS5_PROXY)
  --python <path>                Python interpreter with httpx[socks] (default: python3)
  --now <date>                   Override crawl time (ISO date)
  --help                         Show this help
`;

export function parseArgs(argv) {
  const options = {
    input: path.join('exports', 'crawl.json'),
    output: path.join('exports', 'posts-crawl.json'),
    forumIds: null,
    threadIds: null,
    limit: null,
    resume: false,
    maxPagesPerThread: DEFAULT_MAX_PAGES,
    delayMs: DEFAULT_DELAY_MS,
    socks5File: null,
    proxy: null,
    python: null,
    now: new Date(),
    help: false,
  };
  const valueOptions = new Set([
    '--input', '--output', '--forum-ids', '--thread-ids', '--limit',
    '--max-pages-per-thread', '--delay-ms', '--socks5-file', '--proxy', '--python', '--now',
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--resume') {
      options.resume = true;
      continue;
    }
    if (!valueOptions.has(arg)) {
      throw new CliError(`Unknown argument: ${arg}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new CliError(`Missing value for ${arg}`);
    }
    index += 1;
    if (arg === '--input') {
      options.input = value;
    } else if (arg === '--output') {
      options.output = value;
    } else if (arg === '--forum-ids') {
      options.forumIds = value.split(',').map(Number).filter(Number.isInteger);
      if (!options.forumIds.length) {
        throw new CliError(`Invalid --forum-ids value: ${value}`);
      }
    } else if (arg === '--thread-ids') {
      options.threadIds = value.split(',').map((item) => item.trim()).filter(Boolean);
      if (!options.threadIds.length) {
        throw new CliError(`Invalid --thread-ids value: ${value}`);
      }
    } else if (arg === '--limit') {
      const limit = Number(value);
      if (!Number.isInteger(limit) || limit < 1) {
        throw new CliError(`Invalid --limit value: ${value}`);
      }
      options.limit = limit;
    } else if (arg === '--max-pages-per-thread') {
      const maxPages = Number(value);
      if (!Number.isInteger(maxPages) || maxPages < 1) {
        throw new CliError(`Invalid --max-pages-per-thread value: ${value}`);
      }
      options.maxPagesPerThread = maxPages;
    } else if (arg === '--delay-ms') {
      const delayMs = Number(value);
      if (!Number.isFinite(delayMs) || delayMs < 0) {
        throw new CliError(`Invalid --delay-ms value: ${value}`);
      }
      options.delayMs = delayMs;
    } else if (arg === '--socks5-file') {
      options.socks5File = value;
    } else if (arg === '--proxy') {
      options.proxy = value;
    } else if (arg === '--python') {
      options.python = value;
    } else {
      const parsed = new Date(value);
      if (!Number.isFinite(parsed.getTime())) {
        throw new CliError(`Invalid --now date: ${value}`);
      }
      options.now = parsed;
    }
  }
  return options;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function threadPageUrl(thread) {
  const slug = thread.slug ? `${encodeURIComponent(thread.slug)}.` : '';
  return `${api.SITE_ORIGIN}/threads/${slug}${thread.id}/latest`;
}

export function normalizeCrawlThread(raw, { allowedForums = api.PUBLIC_FORUMS } = {}) {
  if (!raw) {
    return null;
  }
  const id = String(raw.id == null ? '' : raw.id);
  const slug = typeof raw.slug === 'string' ? raw.slug : '';
  const title = String(raw.title || '').replace(/\s+/g, ' ').trim();
  const forumId = Number(raw.forumId);
  if (!/^[1-9]\d{0,14}$/.test(id) || !api.normalizeThreadRecord({
    id,
    slug,
    title,
    startedAt: Number(raw.startedAt) || Date.now(),
    lastActivityAt: Number(raw.lastActivityAt) || Date.now(),
    forumId,
  }, { allowedForums })) {
    return null;
  }
  const posts = [];
  const seen = new Set();
  for (const post of Array.isArray(raw.posts) ? raw.posts : []) {
    if (!post) {
      continue;
    }
    const postId = String(post.id == null ? '' : post.id);
    const postedAt = Number(post.postedAt);
    const text = String(post.text || '').replace(/\s+/g, ' ').trim();
    if (!/^[1-9]\d{0,14}$/.test(postId) || seen.has(postId) || !Number.isFinite(postedAt) || !text) {
      continue;
    }
    seen.add(postId);
    posts.push({ id: postId, postedAt, text: text.slice(0, api.POST_MAX_TEXT_LENGTH || 50000) });
  }
  posts.sort((left, right) => left.postedAt - right.postedAt || Number(left.id) - Number(right.id));
  return { id, slug, title, forumId, posts };
}

export async function crawlPosts({
  threads = [],
  fetchFn = null,
  now = new Date(),
  delayMs = DEFAULT_DELAY_MS,
  maxPagesPerThread = DEFAULT_MAX_PAGES,
  sleep = defaultSleep,
  allowedForums = api.PUBLIC_FORUMS,
  previousThreads = [],
  resume = false,
  parseDocument = (html, url) => new JSDOM(html, { url }).window.document,
  onProgress = null,
} = {}) {
  const cutoff = api.windowCutoff(new Date(now).getTime());
  const fetchHtml = fetchFn || ((url) => directFetchHtml(url));
  const merged = new Map();
  for (const thread of previousThreads) {
    const normalized = normalizeCrawlThread(thread, { allowedForums });
    if (normalized) {
      merged.set(normalized.id, normalized);
    }
  }
  const resumeIds = resume
    ? new Set([...merged.values()].map((thread) => thread.id))
    : new Set();
  const errors = [];
  let skippedExisting = 0;
  let requests = 0;
  let pagesCrawled = 0;
  let stopped = false;
  let crawledThreads = 0;

  const fetchPage = async (url) => {
    if (requests > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    requests += 1;
    return fetchHtml(url);
  };

  for (const rawThread of threads) {
    if (stopped) {
      break;
    }
    const thread = normalizeCrawlThread(rawThread, { allowedForums });
    if (!thread) {
      errors.push({ source: String(rawThread && rawThread.id), code: 'invalid-thread' });
      continue;
    }
    if (resumeIds.has(thread.id)) {
      skippedExisting += 1;
      continue;
    }
    let pageUrl = threadPageUrl(thread);
    const visited = new Set();
    const posts = new Map();
    let pages = 0;
    let failed = false;
    while (pageUrl && pages < maxPagesPerThread && !visited.has(pageUrl) && !stopped && !failed) {
      visited.add(pageUrl);
      let response;
      try {
        response = await fetchPage(pageUrl);
      } catch (error) {
        const code = error instanceof CrawlError ? error.code : 'unexpected';
        errors.push({ source: `thread-${thread.id}`, url: pageUrl, code });
        if (code === 'challenge') {
          stopped = true;
        } else {
          failed = true;
        }
        break;
      }
      let doc;
      try {
        doc = parseDocument(response.text, response.url || pageUrl);
      } catch {
        errors.push({ source: `thread-${thread.id}`, url: pageUrl, code: 'parse' });
        failed = true;
        break;
      }
      if (api.detectChallenge(doc)) {
        errors.push({ source: `thread-${thread.id}`, url: pageUrl, code: 'challenge' });
        stopped = true;
        break;
      }
      const parsed = api.parsePostPage(doc, { threadId: thread.id, currentUrl: pageUrl });
      pages += 1;
      pagesCrawled += 1;
      let newestOnPage = 0;
      for (const post of parsed.posts) {
        newestOnPage = Math.max(newestOnPage, post.postedAt);
        if (post.postedAt >= cutoff) {
          const previous = posts.get(post.id);
          if (!previous || post.postedAt >= previous.postedAt) {
            posts.set(post.id, post);
          }
        }
      }
      if (!parsed.posts.length) {
        // Mark text-less threads (for example image-only posts) as processed so
        // resume does not spend another request on them every round.
        const existing = merged.get(thread.id);
        merged.set(thread.id, {
          id: thread.id,
          slug: thread.slug || (existing && existing.slug) || '',
          title: thread.title || (existing && existing.title) || '',
          forumId: thread.forumId,
          posts: existing ? existing.posts : [],
        });
        if (!existing) {
          errors.push({ source: `thread-${thread.id}`, url: pageUrl, code: 'no-posts' });
        }
        break;
      }
      if (newestOnPage < cutoff) {
        break;
      }
      pageUrl = parsed.prevUrl;
    }
    if (!failed && !stopped) {
      const sortedPosts = [...posts.values()].sort((left, right) => left.postedAt - right.postedAt || Number(left.id) - Number(right.id));
      const existing = merged.get(thread.id);
      merged.set(thread.id, {
        id: thread.id,
        slug: thread.slug || (existing && existing.slug) || '',
        title: thread.title || (existing && existing.title) || '',
        forumId: thread.forumId,
        posts: sortedPosts.length ? sortedPosts : (existing ? existing.posts : []),
      });
      crawledThreads += 1;
    }
    if (typeof onProgress === 'function') {
      try {
        await onProgress({
          threadId: thread.id,
          forumId: thread.forumId,
          pages,
          posts: posts.size,
          crawledThreads,
          totalThreads: threads.length,
          requests,
          pagesCrawled,
          errors: errors.length,
          stopped,
          threads: [...merged.values()],
        });
      } catch {
        // Progress rendering must not abort the crawl.
      }
    }
  }

  return {
    crawledAt: new Date(now).toISOString(),
    requests,
    pagesCrawled,
    crawledThreads,
    skippedExisting,
    totalThreads: threads.length,
    stopped,
    errors,
    threads: [...merged.values()].sort((left, right) => Number(left.id) - Number(right.id)),
  };
}

export function formatPostsCrawlPayload(threads, crawledAt) {
  return {
    crawledAt,
    windowDays: api.WINDOW_DAYS,
    threads: threads.map((thread) => ({
      id: thread.id,
      slug: thread.slug,
      title: thread.title,
      forumId: thread.forumId,
      posts: thread.posts.map((post) => ({ id: post.id, postedAt: post.postedAt, text: post.text })),
    })),
  };
}

async function readThreadList(filePath) {
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new CliError(`Could not read ${filePath}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliError(`Invalid JSON in ${filePath}`);
  }
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (parsed && Array.isArray(parsed.threads)) {
    return parsed.threads;
  }
  throw new CliError(`Input must contain a threads array: ${filePath}`);
}

async function readPreviousPosts(filePath) {
  try {
    const text = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(text);
    if (parsed && Array.isArray(parsed.threads)) {
      return parsed.threads;
    }
  } catch {
    // First run has no previous export.
  }
  return [];
}

export async function runCli(argv, {
  stdout = process.stdout,
  stderr = process.stderr,
  fetchFn = null,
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

  let threads;
  try {
    threads = await readThreadList(options.input);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  threads = threads.filter((thread) => {
    if (!thread) {
      return false;
    }
    if (options.forumIds && !options.forumIds.includes(Number(thread.forumId))) {
      return false;
    }
    if (options.threadIds && !options.threadIds.includes(String(thread.id))) {
      return false;
    }
    return true;
  });
  if (options.limit) {
    threads = threads.slice(0, options.limit);
  }
  const previousThreads = await readPreviousPosts(options.output);

  let activeFetch = fetchFn;
  if (!activeFetch) {
    try {
      const proxyUrl = await resolveProxyUrl({
        proxy: options.proxy,
        socks5File: options.socks5File,
        env,
      });
      activeFetch = proxyUrl
        ? createSocksFetcher({ proxyUrl, python: options.python || env.KK_PYTHON || 'python3', env })
        : ((url) => directFetchHtml(url));
    } catch (error) {
      stderr.write(`${error.message}\n`);
      return 1;
    }
  }

  const result = await crawlPosts({
    threads,
    fetchFn: activeFetch,
    now: options.now,
    delayMs: options.delayMs,
    maxPagesPerThread: options.maxPagesPerThread,
    previousThreads,
    resume: options.resume,
    sleep,
    onProgress: async (progress) => {
      if (progress.threads) {
        await mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
        await writeFile(options.output, `${JSON.stringify(formatPostsCrawlPayload(progress.threads, new Date().toISOString()))}\n`, 'utf8');
      }
      if (progress.pages > 0) {
        stdout.write(`Thread ${progress.threadId} (forum ${progress.forumId}) done: ${progress.pages} pages, ${progress.posts} posts (${progress.crawledThreads}/${progress.totalThreads} threads, ${progress.pagesCrawled} pages total)\n`);
      }
    },
  });

  try {
    await mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(formatPostsCrawlPayload(result.threads, result.crawledAt))}\n`, 'utf8');
  } catch (error) {
    stderr.write(`Could not write ${options.output}: ${error.message}\n`);
    return 1;
  }

  stdout.write(`Requests: ${result.requests}, pages: ${result.pagesCrawled}, threads: ${result.crawledThreads}/${result.totalThreads} (skipped existing: ${result.skippedExisting}), posts stored in total: ${result.threads.reduce((sum, thread) => sum + thread.posts.length, 0)}\n`);
  if (result.errors.length) {
    const summary = result.errors.slice(0, 5).map((item) => `${item.source}:${item.code}`).join(', ');
    stderr.write(`Warnings: ${result.errors.length} error(s) (${summary}${result.errors.length > 5 ? ', ...' : ''})\n`);
  }
  if (result.stopped) {
    stderr.write('Post crawl stopped early after a Cloudflare block; partial results were kept.\n');
  }
  return result.stopped && result.threads.length === 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}

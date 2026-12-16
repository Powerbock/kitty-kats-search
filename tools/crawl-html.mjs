#!/usr/bin/env node

import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import '../kitty-kats-title-search.user.js';
import { CliError, PUBLIC_FORUM_SLUGS, mergeThreads } from './crawl-index.mjs';

const api = globalThis.__KK_TITLE_SEARCH__;
if (!api) {
  throw new Error('Could not load the userscript API');
}

const DEFAULT_DELAY_MS = 1000;
const DEFAULT_MAX_PAGES = 1000;
const DEFAULT_CHECKPOINT_MS = 30000;
const DEFAULT_TIMEOUT_MS = 120000;
const HELPER_PATH = fileURLToPath(new URL('./socks_fetch.py', import.meta.url));

const USAGE = `Usage:
  node tools/crawl-html.mjs [options]

Walks the public forum thread lists page by page until the 180-day cutoff and
writes an updated crawl export. Only thread metadata is stored; no post bodies
or images are read.

Options:
  --output <file>       Crawl export path (default: exports/crawl.json)
  --input <file>        Previous crawl export to merge (default: --output if it exists)
  --delay-ms <ms>       Delay between page requests (default: ${DEFAULT_DELAY_MS})
  --max-pages <n>       Safety limit per forum (default: ${DEFAULT_MAX_PAGES})
  --start-page <n>      First page number to fetch (default: 1; for resuming)
  --forum-ids <ids>     Comma-separated allowlisted forum ids (default: all 51)
  --socks5-file <file>  File with three lines: host:port, username, password
  --proxy <url>         SOCKS5 URL (or set KK_SOCKS5_PROXY / SOCKS5_PROXY)
  --python <path>       Python interpreter with httpx[socks] (default: python3)
  --now <date>          Override crawl time (ISO date)
  --help                Show this help
`;

export class CrawlError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'CrawlError';
    this.code = code;
  }
}

export function parseArgs(argv) {
  const options = {
    input: null,
    output: path.join('exports', 'crawl.json'),
    delayMs: DEFAULT_DELAY_MS,
    maxPages: DEFAULT_MAX_PAGES,
    startPage: 1,
    forumIds: null,
    socks5File: null,
    proxy: null,
    python: null,
    now: new Date(),
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--input' || arg === '--output' || arg === '--delay-ms' || arg === '--max-pages'
      || arg === '--start-page' || arg === '--forum-ids' || arg === '--socks5-file' || arg === '--proxy' || arg === '--python' || arg === '--now') {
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
      } else if (arg === '--max-pages') {
        const maxPages = Number(value);
        if (!Number.isInteger(maxPages) || maxPages < 1) {
          throw new CliError(`Invalid --max-pages value: ${value}`);
        }
        options.maxPages = maxPages;
      } else if (arg === '--start-page') {
        const startPage = Number(value);
        if (!Number.isInteger(startPage) || startPage < 1) {
          throw new CliError(`Invalid --start-page value: ${value}`);
        }
        options.startPage = startPage;
      } else if (arg === '--forum-ids') {
        options.forumIds = value.split(',').map((item) => Number(item.trim())).filter((id) => Number.isInteger(id) && id > 0);
        if (!options.forumIds.length) {
          throw new CliError(`Invalid --forum-ids value: ${value}`);
        }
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
    } else {
      throw new CliError(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

export function buildProxyUrlFromLines(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 3) {
    throw new CliError('SOCKS5 file must contain host:port, username and password lines');
  }
  const [hostPort, username, password] = lines;
  const match = /^([^\s:]+):(\d{1,5})$/.exec(hostPort);
  if (!match) {
    throw new CliError('SOCKS5 host:port line is invalid');
  }
  return `socks5h://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${match[1]}:${match[2]}`;
}

export async function resolveProxyUrl({ proxy = null, socks5File = null, env = process.env } = {}) {
  if (proxy) {
    return proxy;
  }
  if (socks5File) {
    let text;
    try {
      text = await readFile(socks5File, 'utf8');
    } catch (error) {
      throw new CliError(`Could not read SOCKS5 file: ${error.message}`);
    }
    return buildProxyUrlFromLines(text);
  }
  const fromEnv = String(env.KK_SOCKS5_PROXY || env.SOCKS5_PROXY || '').trim();
  return fromEnv || '';
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultParseDocument(html, url) {
  return new JSDOM(html, { url }).window.document;
}

function isBlockedHtml(text) {
  return /Attention Required!|Just a moment|Sorry, you have been blocked/i.test(String(text || '').slice(0, 8000));
}

function defaultHeaders() {
  return {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
  };
}

export async function directFetchHtml(url, { fetchImpl = typeof fetch === 'function' ? fetch : null } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new CrawlError('network', 'fetch is unavailable');
  }
  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers: defaultHeaders() });
  } catch {
    throw new CrawlError('network', 'request failed');
  }
  if (!response || !response.ok) {
    const status = response && response.status ? response.status : 0;
    const blocked = status === 403 || status === 429 || status === 503;
    throw new CrawlError(blocked ? 'challenge' : `http-${status}`, `HTTP ${status}`);
  }
  const text = await response.text();
  if (isBlockedHtml(text)) {
    throw new CrawlError('challenge', 'Cloudflare block detected');
  }
  return { text, url: response.url || url };
}

export function createSocksFetcher({
  proxyUrl,
  python = process.env.KK_PYTHON || 'python3',
  helperPath = HELPER_PATH,
  retries = 6,
  delaySeconds = 1.5,
  timeoutMs = 60000,
  env = process.env,
}) {
  return (url) => new Promise((resolve, reject) => {
    const childEnv = {
      ...env,
      KK_SOCKS5_PROXY: proxyUrl,
      KK_SOCKS_RETRIES: String(retries),
      KK_SOCKS_DELAY: String(delaySeconds),
      KK_SOCKS_TIMEOUT: String(Math.max(1, Math.round(timeoutMs / 1000))),
    };
    execFile(python, [helperPath, url], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs * (retries + 1),
      env: childEnv,
    }, (error, stdout, stderr) => {
      if (!error) {
        if (isBlockedHtml(stdout)) {
          reject(new CrawlError('challenge', 'Cloudflare block detected'));
          return;
        }
        resolve({ text: stdout, url, status: 200 });
        return;
      }
      const code = error.code;
      if (code === 30) {
        reject(new CrawlError('challenge', 'Cloudflare/HTTP block'));
      } else if (code === 31) {
        reject(new CrawlError('http', String(stderr || 'HTTP error').trim().slice(0, 120)));
      } else {
        reject(new CrawlError('network', String(stderr || error.message || 'fetch failed').trim().slice(0, 120)));
      }
    });
  });
}

export async function crawlHtmlBackfill({
  fetchFn = null,
  now = new Date(),
  delayMs = DEFAULT_DELAY_MS,
  sleep = defaultSleep,
  allowedForums = api.PUBLIC_FORUMS,
  forumSlugs = PUBLIC_FORUM_SLUGS,
  forumIds = null,
  maxPages = DEFAULT_MAX_PAGES,
  startPage = 1,
  previousThreads = [],
  parseDocument = defaultParseDocument,
  checkpointMs = DEFAULT_CHECKPOINT_MS,
  clock = () => Date.now(),
  onProgress = null,
  onCheckpoint = null,
} = {}) {
  const nowMs = new Date(now).getTime();
  const cutoff = api.windowCutoff(nowMs);
  const fetchHtml = fetchFn || ((url) => directFetchHtml(url));
  const allowedIds = Object.keys(allowedForums).map(Number).filter((id) => forumSlugs[id]);
  const targetIds = Array.isArray(forumIds) && forumIds.length
    ? forumIds.filter((id) => allowedIds.includes(id))
    : allowedIds;
  const collected = [];
  const errors = [];
  const completedForums = [];
  let requests = 0;
  let pagesCrawled = 0;
  let stopped = false;
  let lastCheckpointAt = 0;

  const writeCheckpoint = async (force = false) => {
    if (typeof onCheckpoint !== 'function') {
      return;
    }
    const nowClock = clock();
    if (!force && nowClock - lastCheckpointAt < checkpointMs) {
      return;
    }
    lastCheckpointAt = nowClock;
    try {
      await onCheckpoint(mergeThreads(previousThreads, collected, { allowedForums }));
    } catch {
      // A checkpoint failure must not abort the crawl.
    }
  };

  const waitBeforeRequest = async () => {
    if (requests > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    requests += 1;
  };

  for (const forumId of targetIds) {
    if (stopped) {
      break;
    }
    const slug = forumSlugs[forumId];
    let currentUrl = startPage > 1
      ? `${api.SITE_ORIGIN}/forums/${slug}.${forumId}/page-${startPage}`
      : `${api.SITE_ORIGIN}/forums/${slug}.${forumId}/`;
    const visited = new Set();
    let forumPages = 0;
    let forumFailed = false;

    while (currentUrl && forumPages < maxPages && !visited.has(currentUrl) && !stopped && !forumFailed) {
      visited.add(currentUrl);
      await waitBeforeRequest();
      let page;
      let pageAttempt = 0;
      while (!page && pageAttempt < 2) {
        pageAttempt += 1;
        try {
          page = await fetchHtml(currentUrl);
        } catch (error) {
          const code = error instanceof CrawlError ? error.code : 'unexpected';
          if (code === 'network' && pageAttempt < 2) {
            await sleep(delayMs || 500);
            continue;
          }
          errors.push({ source: `forum-${forumId}`, url: currentUrl, code });
          if (code === 'challenge') {
            stopped = true;
          } else {
            forumFailed = true;
          }
          break;
        }
      }
      if (!page) {
        break;
      }

      let doc;
      try {
        doc = parseDocument(page.text, page.url || currentUrl);
      } catch {
        errors.push({ source: `forum-${forumId}`, url: currentUrl, code: 'parse' });
        forumFailed = true;
        break;
      }
      if (api.detectChallenge(doc)) {
        errors.push({ source: `forum-${forumId}`, url: currentUrl, code: 'challenge' });
        stopped = true;
        break;
      }
      if (!doc || typeof doc.querySelector !== 'function' || !doc.querySelector('.p-body-pageContent')) {
        errors.push({ source: `forum-${forumId}`, url: currentUrl, code: 'invalid-page' });
        forumFailed = true;
        break;
      }

      const records = api.parseThreadList(doc, {
        defaultForum: { id: forumId },
        allowedForums,
      });
      const inWindow = records.filter((record) => record.lastActivityAt >= cutoff);
      collected.push(...inWindow);
      pagesCrawled += 1;
      forumPages += 1;

      if (typeof onProgress === 'function') {
        try {
          await onProgress({
            forumId,
            page: forumPages,
            url: currentUrl,
            requests,
            pagesCrawled,
            inWindow: inWindow.length,
            records: records.length,
            errors: errors.length,
            completedForums: completedForums.length,
            totalForums: targetIds.length,
            stopped,
          });
        } catch {
          // Progress rendering must never abort the crawl.
        }
      }
      await writeCheckpoint(false);

      if (!records.length) {
        if (forumPages > 1) {
          errors.push({ source: `forum-${forumId}`, url: currentUrl, code: 'empty-page' });
          forumFailed = true;
        }
        break;
      }
      const newestOnPage = records.reduce((max, record) => Math.max(max, record.lastActivityAt), 0);
      if (newestOnPage < cutoff) {
        break;
      }
      const nextUrl = api.findNextPageUrl(doc, page.url || currentUrl);
      if (!nextUrl) {
        break;
      }
      currentUrl = nextUrl;
    }

    if (!forumFailed && !stopped) {
      completedForums.push(forumId);
    }
    await writeCheckpoint(true);
    if (typeof onProgress === 'function') {
      try {
        await onProgress({
          forumDone: forumId,
          forumPages,
          requests,
          pagesCrawled,
          errors: errors.length,
          completedForums: completedForums.length,
          totalForums: targetIds.length,
          stopped,
        });
      } catch {
        // Ignore progress errors.
      }
    }
  }

  const threads = mergeThreads(previousThreads, collected, { allowedForums });
  return {
    crawledAt: new Date(now).toISOString(),
    requests,
    pagesCrawled,
    forumsCompleted: completedForums,
    totalForums: targetIds.length,
    stopped,
    errors,
    threads,
  };
}

export function formatCrawlPayload(threads, crawledAt) {
  return {
    crawledAt,
    windowDays: api.WINDOW_DAYS,
    threads: threads.map((thread) => ({
      id: thread.id,
      slug: thread.slug,
      title: thread.title,
      ...(thread.prefix ? { prefix: thread.prefix } : {}),
      ...(thread.author ? { author: thread.author } : {}),
      startedAt: thread.startedAt,
      lastActivityAt: thread.lastActivityAt,
      forumId: thread.forumId,
    })),
  };
}

async function readThreadArray(filePath) {
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return [];
    }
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
  throw new CliError(`Input must be an array or an object with a threads array: ${filePath}`);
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

  let previousThreads;
  try {
    previousThreads = await readThreadArray(options.input || options.output);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }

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
        : (url) => directFetchHtml(url);
    } catch (error) {
      stderr.write(`${error.message}\n`);
      return 1;
    }
  }

  const result = await crawlHtmlBackfill({
    fetchFn: activeFetch,
    now: options.now,
    delayMs: options.delayMs,
    maxPages: options.maxPages,
    startPage: options.startPage,
    forumIds: options.forumIds,
    previousThreads,
    sleep,
    onProgress: (progress) => {
      if (progress.forumDone) {
        stdout.write(`Forum ${progress.forumDone} done: ${progress.forumPages} pages (${progress.completedForums}/${progress.totalForums} forums, ${progress.pagesCrawled} pages total, ${progress.errors} errors)\n`);
      } else if (progress.page === 1 || progress.page % 20 === 0) {
        stdout.write(`Forum ${progress.forumId} page ${progress.page}: ${progress.inWindow}/${progress.records} in window (${progress.pagesCrawled} pages total)\n`);
      }
    },
    onCheckpoint: async (threads) => {
      try {
        await mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
        await writeFile(options.output, `${JSON.stringify(formatCrawlPayload(threads, new Date().toISOString()))}\n`, 'utf8');
      } catch {
        // Keep crawling even if a periodic checkpoint cannot be written.
      }
    },
  });

  const payload = formatCrawlPayload(result.threads, result.crawledAt);
  try {
    await mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(payload)}\n`, 'utf8');
  } catch (error) {
    stderr.write(`Could not write ${options.output}: ${error.message}\n`);
    return 1;
  }

  stdout.write(`Requests: ${result.requests}, pages: ${result.pagesCrawled}, forums completed: ${result.forumsCompleted.length}/${result.totalForums}, threads stored: ${result.threads.length}\n`);
  if (result.errors.length) {
    const summary = result.errors.slice(0, 5).map((item) => `${item.source}:${item.code}`).join(', ');
    stderr.write(`Warnings: ${result.errors.length} page request(s) failed (${summary})${result.errors.length > 5 ? ', ...' : ''}\n`);
  }
  if (result.stopped) {
    stderr.write('Crawl stopped early after a Cloudflare block; partial results were kept.\n');
  }
  return result.stopped && result.threads.length === 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}

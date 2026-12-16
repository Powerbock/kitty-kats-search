#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import '../kitty-kats-title-search.user.js';

const api = globalThis.__KK_TITLE_SEARCH__;
if (!api) {
  throw new Error('Could not load the userscript API');
}

export const SITE_ORIGIN = api.SITE_ORIGIN;

// Canonical public forum slugs from the public forum index. The allowlist
// itself lives in the userscript (PUBLIC_FORUMS); this map only provides the
// URL slugs used for the public per-forum RSS feeds.
export const PUBLIC_FORUM_SLUGS = Object.freeze({
  6: 'celebrity-pictures',
  15: 'picture-thumbs-posts-rar-files',
  27: 'technical-problems-issues-help-tutorials-etc',
  43: 'hardcore-complete-picture-sets',
  53: 'anime-hentai-and-comics',
  54: 'kitty-kats-top-models-pictures-videos',
  83: 'vintage-porn',
  118: 'amateur-movies',
  138: 'adult-magazines',
  180: 'music',
  185: 'games',
  214: 'leather-latex',
  222: 'hq-fine-art-videos',
  226: 'hardcore-scenes-hd-sd',
  227: 'full-hardcore-movies-dvd-rips-iso',
  228: 'internet-models-general-forum',
  229: 'mature-women',
  230: 'flexi-girls-gymnasts-muscle-girls',
  231: 'body-modifications',
  232: 'fucking-machines-large-insertions',
  233: 'asian-porn-censored-uncensored',
  235: 'amateur-pictures',
  238: 'model-discussion-requests',
  239: 'fine-art-discussion-requests',
  241: 'music-videos-live-shows-and-documentaries',
  242: 'webcam-girls',
  247: 'amateurs-discussion-requests',
  249: 'celebrity-film-clips-scenes',
  250: 'celebrities-discussion-requests',
  254: 'pornographic-potpourri',
  255: 'fetish-discussion-requests',
  256: 'hardcore-discussion-requests',
  257: 'general-discussion-entertainment-requests',
  258: 'pregnant-and-lactation',
  259: 'post-development',
  264: 'introductions',
  268: 'amateur-webcam-girls',
  269: 'rules-site-news',
  276: 'solo-big-boob-girls',
  277: 'big-boob-models-in-lesbian-hardcore-action',
  278: 'xxl-girls',
  282: 'bikini',
  283: 'pantyhose',
  285: 'tattoos-piercing-bodypainting',
  287: 'transsexual-pictures-and-videos',
  288: 'hairy-girls',
  290: 'girls-outfit-discussion-request-section',
  291: 'transsexual-discussion-request',
  292: 'big-boob-girl-discussion-requests',
  297: 'zip-rar-sets-megathreads',
  301: 'nonnude-models',
});

const GLOBAL_FEED_URL = `${SITE_ORIGIN}/forums/-/index.rss`;
const GLOBAL_FEEDS = [GLOBAL_FEED_URL, `${GLOBAL_FEED_URL}?order=post_date`];
const BROWSER_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 20000;
const DOMParserImpl = new JSDOM('').window.DOMParser;

const USAGE = `Usage:
  node tools/crawl-index.mjs [options]

Fetches the public forum RSS feeds (global and per allowlisted public forum)
and writes a crawl export that tools/build-index.mjs can turn into the shared
index. No post bodies or images are read or stored.

Options:
  --output <file>   Crawl export path (default: exports/crawl.json)
  --input <file>    Previous crawl export to merge (default: --output if it exists)
  --delay-ms <ms>   Delay between requests (default: ${DEFAULT_DELAY_MS})
  --global-only     Only fetch the global latest/newest feeds (fast RSS refresh)
  --now <date>      Override crawl time (ISO date)
  --help            Show this help
`;

export class CliError extends Error {}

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
    now: new Date(),
    globalOnly: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--global-only') {
      options.globalOnly = true;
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

export function forumFeedUrls(forumId, forumSlugs = PUBLIC_FORUM_SLUGS) {
  const slug = forumSlugs[forumId];
  const id = Number(forumId);
  if (!Number.isInteger(id) || !slug) {
    throw new CliError(`Missing public forum slug for forum ${forumId}`);
  }
  const base = `${SITE_ORIGIN}/forums/${slug}.${id}/index.rss`;
  return [base, `${base}?order=post_date`];
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBlockedBody(text) {
  return /Attention Required!|Just a moment|Sorry, you have been blocked/i.test(String(text || '').slice(0, 4000));
}

async function fetchFeedText(fetchImpl, url, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new CrawlError('network', 'fetch is unavailable');
  }
  let response;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'user-agent': BROWSER_USER_AGENT,
        accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.8',
      },
      signal: controller ? controller.signal : undefined,
    });
    if (!response || !response.ok) {
      const status = response && response.status ? response.status : 0;
      const blocked = status === 403 || status === 429 || status === 503;
      throw new CrawlError(blocked ? 'challenge' : `http-${status}`, `RSS request returned HTTP ${status}`);
    }
    const text = await response.text();
    if (isBlockedBody(text)) {
      throw new CrawlError('challenge', 'Cloudflare challenge detected');
    }
    return text;
  } catch (error) {
    if (error instanceof CrawlError) {
      throw error;
    }
    throw new CrawlError('network', `RSS request failed: ${error && error.message ? error.message : error}`);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export function mergeThreads(previousThreads, newThreads, { allowedForums = api.PUBLIC_FORUMS } = {}) {
  const merged = new Map();
  for (const raw of [...(previousThreads || []), ...(newThreads || [])]) {
    const record = api.normalizeThreadRecord(raw, { allowedForums });
    if (!record) {
      continue;
    }
    const previous = merged.get(record.id);
    if (!previous) {
      merged.set(record.id, record);
      continue;
    }
    const newer = record.lastActivityAt >= previous.lastActivityAt ? record : previous;
    const older = newer === record ? previous : record;
    merged.set(record.id, {
      ...newer,
      startedAt: Math.min(previous.startedAt, record.startedAt),
      lastActivityAt: Math.max(previous.lastActivityAt, record.lastActivityAt),
      prefix: newer.prefix || older.prefix || '',
      author: newer.author || older.author || '',
    });
  }
  return [...merged.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt || Number(b.id) - Number(a.id));
}

export async function crawlRssIndex({
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  now = new Date(),
  delayMs = DEFAULT_DELAY_MS,
  sleep = defaultSleep,
  allowedForums = api.PUBLIC_FORUMS,
  forumSlugs = PUBLIC_FORUM_SLUGS,
  previousThreads = [],
  globalOnly = false,
  onProgress = null,
} = {}) {
  const forumIds = Object.keys(allowedForums).map(Number).filter((id) => Object.prototype.hasOwnProperty.call(forumSlugs, id));
  const records = [];
  const errors = [];
  let requests = 0;
  let forumsScanned = 0;
  let stopped = false;

  const requestDelay = async () => {
    if (requests > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    requests += 1;
  };

  const handleFailure = (error, label) => {
    const code = error instanceof CrawlError ? error.code : 'unexpected';
    errors.push({ source: label, code });
    if (code === 'challenge') {
      stopped = true;
    }
  };

  try {
    for (const url of GLOBAL_FEEDS) {
      if (stopped) {
        break;
      }
      await requestDelay();
      try {
        const globalXml = await fetchFeedText(fetchImpl, url);
        records.push(...api.parseRssFeed(globalXml, {
          defaultForum: null,
          allowedForums,
          DOMParserImpl,
        }));
      } catch (error) {
        handleFailure(error, 'global');
      }
    }

    for (const forumId of forumIds) {
      if (stopped || globalOnly) {
        break;
      }
      const urls = forumFeedUrls(forumId, forumSlugs);
      const forum = { id: forumId };
      let forumFailed = false;
      for (const url of urls) {
        if (stopped || forumFailed) {
          break;
        }
        await requestDelay();
        try {
          const xml = await fetchFeedText(fetchImpl, url);
          records.push(...api.parseRssFeed(xml, {
            defaultForum: forum,
            allowedForums,
            DOMParserImpl,
          }));
        } catch (error) {
          handleFailure(error, String(forumId));
          forumFailed = true;
        }
      }
      if (!forumFailed) {
        forumsScanned += 1;
      }
      if (typeof onProgress === 'function') {
        try {
          await onProgress({ scanned: forumsScanned, total: forumIds.length, requests, records: records.length, errors: errors.length });
        } catch {
          // Progress output must never abort the crawl.
        }
      }
    }
  } catch (error) {
    handleFailure(error, 'crawl');
  }

  const threads = mergeThreads(previousThreads, records, { allowedForums });
  return {
    crawledAt: new Date(now).toISOString(),
    requests,
    forumsScanned,
    totalForums: forumIds.length,
    stopped,
    errors,
    threads,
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
    throw error;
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

export async function runCli(argv, { stdout = process.stdout, stderr = process.stderr, fetchImpl, sleep } = {}) {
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

  const inputPath = options.input || options.output;
  let previousThreads;
  try {
    previousThreads = await readThreadArray(inputPath);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }

  const result = await crawlRssIndex({
    fetchImpl: fetchImpl || (typeof fetch === 'function' ? fetch : null),
    now: options.now,
    delayMs: options.delayMs,
    sleep,
    previousThreads,
    globalOnly: options.globalOnly,
    onProgress: ({ scanned, total }) => {
      if (scanned > 0 && (scanned % 10 === 0 || scanned === total)) {
        stdout.write(`Scanned ${scanned}/${total} forums\n`);
      }
    },
  });

  const payload = {
    crawledAt: result.crawledAt,
    windowDays: api.WINDOW_DAYS,
    threads: result.threads.map((thread) => ({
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

  try {
    await mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(payload)}\n`, 'utf8');
  } catch (error) {
    stderr.write(`Could not write ${options.output}: ${error.message}\n`);
    return 1;
  }

  stdout.write(`Requests: ${result.requests}, forums scanned: ${result.forumsScanned}/${result.totalForums}, threads stored: ${result.threads.length}\n`);
  if (result.errors.length) {
    const summary = result.errors.slice(0, 5).map((item) => `${item.source}:${item.code}`).join(', ');
    stderr.write(`Warnings: ${result.errors.length} feed request(s) failed (${summary})${result.errors.length > 5 ? ', ...' : ''}\n`);
  }
  if (result.stopped) {
    stderr.write('Crawl stopped early after a Cloudflare block; partial results were kept.\n');
    return result.threads.length > 0 ? 0 : 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}

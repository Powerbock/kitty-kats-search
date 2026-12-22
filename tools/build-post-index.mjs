#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import '../kitty-kats-title-search.user.js';

const api = globalThis.__KK_TITLE_SEARCH__;
if (!api) {
  throw new Error('Could not load the userscript API');
}

class CliError extends Error {}

const DEFAULT_MAX_CHUNK_JSON_BYTES = 40 * 1024 * 1024;

const USAGE = `Usage:
  node tools/build-post-index.mjs [options]

Builds the internal, opt-in post-content chunks (not published by default).
Requires explicit forum administration approval before any public release.

Options:
  --input <file>        Post crawl export (default: exports/posts-crawl-all.json)
  --output-dir <dir>    Output directory (default: exports/post-index)
  --max-chunk-bytes <n> Split large forums into thread batches below this JSON size (default: ${DEFAULT_MAX_CHUNK_JSON_BYTES})
  --now <date>          Override build time (ISO date)
  --help                Show this help
`;

export function parseArgs(argv) {
  const options = {
    input: path.join('exports', 'posts-crawl-all.json'),
    outputDir: path.join('exports', 'post-index'),
    maxChunkBytes: DEFAULT_MAX_CHUNK_JSON_BYTES,
    now: new Date(),
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--input' || arg === '--output-dir' || arg === '--max-chunk-bytes' || arg === '--now') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new CliError(`Missing value for ${arg}`);
      }
      index += 1;
      if (arg === '--input') {
        options.input = value;
      } else if (arg === '--output-dir') {
        options.outputDir = value;
      } else if (arg === '--max-chunk-bytes') {
        const bytes = Number(value);
        if (!Number.isInteger(bytes) || bytes < 256) {
          throw new CliError(`Invalid --max-chunk-bytes value: ${value}`);
        }
        options.maxChunkBytes = bytes;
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

function cleanText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, api.POST_MAX_TEXT_LENGTH || 50000);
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
    if (url.protocol !== 'https:' || url.origin !== api.SITE_ORIGIN) {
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

export function buildPostIndex(payload, { now = new Date(), allowedForums = api.PUBLIC_FORUMS, maxChunkJsonBytes = DEFAULT_MAX_CHUNK_JSON_BYTES } = {}) {
  const rawThreads = Array.isArray(payload) ? payload : payload && payload.threads;
  if (!Array.isArray(rawThreads)) {
    throw new CliError('Input must contain a threads array');
  }
  const nowMs = new Date(now).getTime();
  const cutoff = api.windowCutoff(nowMs);
  const generatedAt = new Date(now).toISOString();
  const byForum = new Map();
  const stats = { totalThreads: rawThreads.length, keptThreads: 0, skippedThreads: 0, keptPosts: 0, droppedPosts: 0 };

  for (const rawThread of rawThreads) {
    if (!rawThread) {
      stats.skippedThreads += 1;
      continue;
    }
    const id = String(rawThread.id == null ? '' : rawThread.id);
    const slug = typeof rawThread.slug === 'string' ? rawThread.slug : '';
    const title = String(rawThread.title || '').replace(/\s+/g, ' ').trim();
    const forumId = Number(rawThread.forumId);
    if (!/^[1-9]\d{0,14}$/.test(id) || !title || title.length > 600
      || !/^[1-9]\d{0,14}$/.test(String(rawThread.forumId)) || !Number.isInteger(forumId)
      || !Object.prototype.hasOwnProperty.call(allowedForums, String(forumId))
      || !api.normalizeThreadRecord({ id, slug, title, startedAt: nowMs, lastActivityAt: nowMs, forumId })) {
      stats.skippedThreads += 1;
      continue;
    }
    const posts = [];
    const seenPostIds = new Set();
    for (const rawPost of Array.isArray(rawThread.posts) ? rawThread.posts : []) {
      if (!rawPost) {
        stats.droppedPosts += 1;
        continue;
      }
      const postId = String(rawPost.id == null ? '' : rawPost.id);
      const postedAt = Number(rawPost.postedAt);
      const text = cleanText(rawPost.text);
      if (!isValidPostId(postId) || seenPostIds.has(postId) || !Number.isFinite(postedAt)
        || postedAt < cutoff || !text) {
        stats.droppedPosts += 1;
        continue;
      }
      seenPostIds.add(postId);
      const post = { id: postId, postedAt, text };
      const url = normalizePostUrl(rawPost.url);
      if (url) {
        post.url = url;
      }
      if (rawPost.source === 'rss') {
        post.source = 'rss';
      }
      posts.push(post);
    }
    if (!posts.length) {
      stats.skippedThreads += 1;
      continue;
    }
    posts.sort((left, right) => left.postedAt - right.postedAt || Number(left.id) - Number(right.id));
    if (!byForum.has(forumId)) {
      byForum.set(forumId, []);
    }
    byForum.get(forumId).push({ id, slug, title, posts });
    stats.keptThreads += 1;
    stats.keptPosts += posts.length;
  }

  const chunks = [];
  const manifestChunks = [];
  for (const forumId of [...byForum.keys()].sort((a, b) => a - b)) {
    const threads = byForum.get(forumId).sort((left, right) => Number(left.id) - Number(right.id));
    const headerSize = Buffer.byteLength(JSON.stringify({
      format: api.POST_INDEX_FORMAT,
      version: api.POST_INDEX_VERSION,
      generatedAt,
      windowDays: api.WINDOW_DAYS,
      forumId,
      threads: [],
    }));
    const parts = [];
    let batch = [];
    let batchBytes = headerSize;
    for (const thread of threads) {
      const entryBytes = Buffer.byteLength(JSON.stringify(thread)) + 1;
      if (batch.length && batchBytes + entryBytes > maxChunkJsonBytes) {
        parts.push(batch);
        batch = [];
        batchBytes = headerSize;
      }
      batch.push(thread);
      batchBytes += entryBytes;
    }
    if (batch.length) {
      parts.push(batch);
    }
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      const partThreads = parts[partIndex];
      const file = parts.length === 1
        ? `kk-post-index-${forumId}.json.gz`
        : `kk-post-index-${forumId}-part-${partIndex + 1}.json.gz`;
      const forumPayload = {
        format: api.POST_INDEX_FORMAT,
        version: api.POST_INDEX_VERSION,
        generatedAt,
        windowDays: api.WINDOW_DAYS,
        forumId,
        threads: partThreads,
      };
      const json = JSON.stringify(forumPayload);
      const postCount = partThreads.reduce((sum, thread) => sum + thread.posts.length, 0);
      chunks.push({
        forumId,
        file,
        json,
        gzip: gzipSync(Buffer.from(json, 'utf8'), { level: 9 }),
        threadCount: partThreads.length,
        postCount,
      });
      manifestChunks.push({ forumId, file, threadCount: partThreads.length, postCount });
    }
  }
  const manifest = {
    format: api.POST_MANIFEST_FORMAT,
    version: api.POST_MANIFEST_VERSION,
    generatedAt,
    windowDays: api.WINDOW_DAYS,
    chunks: manifestChunks,
  };
  return { manifest, chunks, stats };
}

export async function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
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
  let payload;
  try {
    payload = JSON.parse(await readFile(options.input, 'utf8'));
  } catch (error) {
    stderr.write(`Could not read ${options.input}: ${error.message}\n`);
    return 1;
  }
  let built;
  try {
    built = buildPostIndex(payload, { now: options.now, maxChunkJsonBytes: options.maxChunkBytes });
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  try {
    await mkdir(options.outputDir, { recursive: true });
    await writeFile(path.join(options.outputDir, 'kk-post-manifest.json'), `${JSON.stringify(built.manifest)}\n`, 'utf8');
    for (const chunk of built.chunks) {
      await writeFile(path.join(options.outputDir, chunk.file), chunk.gzip);
    }
  } catch (error) {
    stderr.write(`Could not write ${options.outputDir}: ${error.message}\n`);
    return 1;
  }
  stdout.write(`Built ${built.chunks.length} post chunk(s): ${built.stats.keptThreads} threads, ${built.stats.keptPosts} posts (dropped ${built.stats.droppedPosts} posts, skipped ${built.stats.skippedThreads} threads)\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}

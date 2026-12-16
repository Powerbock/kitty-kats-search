import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import '../kitty-kats-title-search.user.js';

export const api = globalThis.__KK_TITLE_SEARCH__;

const fixturesDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

export const FIXED_NOW = Date.parse('2026-12-16T18:00:00Z');
export const REGRESSION_ID = '2938029';
export const REGRESSION_SLUG = 'stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026';
export const REGRESSION_URL = `https://kitty-kats.net/threads/${REGRESSION_SLUG}.${REGRESSION_ID}/`;
export const REGRESSION_TITLE = 'Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)';

export function fixture(name) {
  return readFileSync(path.join(fixturesDirectory, name), 'utf8');
}

export function fixtureDom(name, url = 'https://kitty-kats.net/') {
  return new JSDOM(fixture(name), { url });
}

export function htmlDom(html, url = 'https://kitty-kats.net/') {
  return new JSDOM(html, { url });
}

export function makeIdb() {
  return new IDBFactory();
}

let dbCounter = 0;

export function uniqueDbName(prefix = 'kk_test') {
  dbCounter += 1;
  return `${prefix}_${dbCounter}`;
}

export function makeThread(overrides = {}) {
  const base = {
    id: '2930001',
    slug: 'sample-thread',
    title: 'Sample Thread',
    prefix: '',
    author: 'Tester',
    startedAt: FIXED_NOW - 2 * api.DAY_MS,
    lastActivityAt: FIXED_NOW - api.DAY_MS,
    forumId: 15,
  };
  const record = api.normalizeThreadRecord({ ...base, ...overrides });
  if (!record) {
    throw new Error(`Invalid test thread: ${JSON.stringify(overrides)}`);
  }
  return record;
}

export function regressionThread(overrides = {}) {
  return makeThread({
    id: REGRESSION_ID,
    slug: REGRESSION_SLUG,
    title: REGRESSION_TITLE,
    prefix: 'MPL Studios',
    author: 'Allin',
    startedAt: Date.parse('2026-12-16T08:23:29+0000'),
    lastActivityAt: Date.parse('2026-12-16T08:23:29+0000'),
    forumId: 15,
    ...overrides,
  });
}

export function makeSharedIndex(threads, overrides = {}) {
  const forums = {};
  for (const thread of threads) {
    if (Object.prototype.hasOwnProperty.call(api.PUBLIC_FORUMS, String(thread.forumId))) {
      forums[String(thread.forumId)] = api.PUBLIC_FORUMS[String(thread.forumId)];
    }
  }
  return {
    format: api.INDEX_FORMAT,
    version: api.INDEX_FORMAT_VERSION,
    generatedAt: new Date(FIXED_NOW).toISOString(),
    windowDays: api.WINDOW_DAYS,
    forums,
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
    ...overrides,
  };
}

export function binaryResponse(bytes, { status = 200, url = '' } = {}) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    arrayBuffer: async () => view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength),
    text: async () => new TextDecoder().decode(view),
  };
}

export function htmlResponse(html, { status = 200, url = '' } = {}) {
  return binaryResponse(new TextEncoder().encode(html), { status, url });
}

export function jsonResponse(value, options = {}) {
  return binaryResponse(new TextEncoder().encode(JSON.stringify(value)), options);
}

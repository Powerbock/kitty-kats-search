import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  binaryResponse,
  makeIdb,
  makeSharedIndex,
  makeThread,
  regressionThread,
  uniqueDbName,
} from './helpers.js';

async function withDb(run) {
  const idb = makeIdb();
  const db = await api.openDatabase(idb, uniqueDbName());
  try {
    return await run(db, idb);
  } finally {
    db.close();
  }
}

test('opens the kk_title_search schema with threads and meta stores', async () => {
  await withDb(async (db) => {
    assert.equal(db.name.startsWith('kk_test_'), true);
    assert.equal(db.objectStoreNames.contains('threads'), true);
    assert.equal(db.objectStoreNames.contains('meta'), true);
    const transaction = db.transaction('threads', 'readonly');
    const store = transaction.objectStore('threads');
    assert.equal(store.keyPath, 'id');
    assert.equal(store.indexNames.contains('lastActivityAt'), true);
    assert.equal(store.index('lastActivityAt').keyPath, 'lastActivityAt');
  });
});

test('upserts deduplicate by id, ignore older data and never store extra fields', async () => {
  await withDb(async (db) => {
    const first = makeThread({
      id: '2941001',
      slug: 'first-thread',
      title: 'First Thread Title',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    });
    const olderCopy = makeThread({
      id: '2941001',
      slug: 'first-thread',
      title: 'Older Copy Of Title',
      lastActivityAt: FIXED_NOW - 5 * api.DAY_MS,
    });
    const privateRecord = {
      ...makeThread({ id: '2941002', slug: 'private-thread', title: 'Private Thread' }),
      forumId: 300,
      forumLabel: 'The Twilight Zone',
    };

    const inserted = await api.upsertThreads(db, [olderCopy, privateRecord, first, { ...first, body: 'must not be stored', token: 'secret' }]);
    assert.deepEqual(inserted, { inserted: 1, updated: 0, unchanged: 0 });

    let records = await api.getAllThreads(db);
    assert.equal(records.length, 1);
    assert.equal(records[0].title, 'First Thread Title');
    assert.equal(records[0].forumLabel, 'Picture (Thumbs) Posts & RAR-files');
    assert.equal('body' in records[0], false);
    assert.equal('token' in records[0], false);

    const unchanged = await api.upsertThreads(db, [first]);
    assert.deepEqual(unchanged, { inserted: 0, updated: 0, unchanged: 1 });

    const newer = makeThread({
      id: '2941001',
      slug: 'first-thread',
      title: 'Updated Thread Title',
      lastActivityAt: FIXED_NOW - 1000,
    });
    const updated = await api.upsertThreads(db, [newer]);
    assert.deepEqual(updated, { inserted: 0, updated: 1, unchanged: 0 });

    const stale = await api.upsertThreads(db, [makeThread({
      id: '2941001',
      slug: 'first-thread',
      title: 'Stale Title Must Not Win',
      lastActivityAt: FIXED_NOW - 2 * api.DAY_MS,
    })]);
    assert.deepEqual(stale, { inserted: 0, updated: 0, unchanged: 1 });

    records = await api.getAllThreads(db);
    assert.equal(records[0].title, 'Updated Thread Title');
  });
});

test('prunes threads whose last activity is older than the cutoff', async () => {
  await withDb(async (db) => {
    const cutoff = api.windowCutoff(FIXED_NOW);
    await api.upsertThreads(db, [
      makeThread({ id: '2942001', slug: 'current', title: 'Current Thread', lastActivityAt: cutoff }),
      makeThread({ id: '2942002', slug: 'expired', title: 'Expired Thread', lastActivityAt: cutoff - 1 }),
      makeThread({ id: '2942003', slug: 'newer', title: 'Newer Thread', lastActivityAt: FIXED_NOW }),
    ]);

    assert.equal(await api.pruneExpiredThreads(db, cutoff), 1);
    assert.deepEqual((await api.getAllThreads(db)).map((thread) => thread.id).sort(), ['2942001', '2942003']);
    assert.equal(await api.pruneExpiredThreads(db, cutoff), 0);
  });
});

test('validates shared index envelopes strictly', () => {
  const valid = makeSharedIndex([regressionThread()]);
  const validated = api.validateSharedIndex(valid, { now: FIXED_NOW });
  assert.equal(validated.received, 1);
  assert.equal(validated.skipped, 0);
  assert.equal(validated.threads[0].id, REGRESSION_ID);
  assert.equal(validated.threads[0].forumLabel, 'Picture (Thumbs) Posts & RAR-files');

  const invalidCases = [
    [null, /must be an object/],
    [{ ...valid, format: 'something-else' }, /Unsupported index format/],
    [{ ...valid, version: 2 }, /Unsupported index version/],
    [{ ...valid, windowDays: 30 }, /Unsupported index window/],
    [{ ...valid, generatedAt: 'not a date' }, /Invalid generatedAt/],
    [{ ...valid, forums: [] }, /forum list/],
    [{ ...valid, threads: {} }, /thread list/],
  ];
  for (const [payload, pattern] of invalidCases) {
    assert.throws(() => api.validateSharedIndex(payload, { now: FIXED_NOW }), pattern);
  }
});

test('shared index validation filters private forums, malformed rows, expired threads and duplicates', () => {
  const olderDuplicate = regressionThread({
    id: '2930005',
    slug: 'duplicate-thread',
    title: 'Duplicate Thread Older Copy',
    lastActivityAt: FIXED_NOW - 20 * api.DAY_MS,
    startedAt: FIXED_NOW - 30 * api.DAY_MS,
  });
  const newerDuplicate = regressionThread({
    id: '2930005',
    slug: 'duplicate-thread',
    title: 'Duplicate Thread Newer Copy',
    lastActivityAt: FIXED_NOW - 2 * api.DAY_MS,
    startedAt: FIXED_NOW - 30 * api.DAY_MS,
  });
  const privateRaw = {
    ...makeThread({ id: '2930006', slug: 'members-thread', title: 'Members Only Thread' }),
    forumId: 300,
  };
  const expired = makeThread({
    id: '2930007',
    slug: 'expired-thread',
    title: 'Expired Thread',
    lastActivityAt: FIXED_NOW - 181 * api.DAY_MS,
  });
  const payload = makeSharedIndex([regressionThread(), olderDuplicate, newerDuplicate]);
  payload.threads.push(
    privateRaw,
    expired,
    { id: 'bad', title: 'Broken', body: 'must never survive' },
    { ...regressionThread({ id: '2930008', slug: 'extra-fields', title: 'Extra Fields Thread' }), body: 'secret body', image: 'https://example.org/a.jpg' },
  );
  payload.extraTopLevel = { token: 'secret' };

  const validated = api.validateSharedIndex(payload, { now: FIXED_NOW });
  assert.equal(validated.received, payload.threads.length);
  assert.equal(validated.threads.length, 3);
  assert.equal(validated.skipped, payload.threads.length - 3);

  const byId = new Map(validated.threads.map((thread) => [thread.id, thread]));
  assert.equal(byId.has('2930006'), false);
  assert.equal(byId.has('2930007'), false);
  assert.equal(byId.get('2930005').title, 'Duplicate Thread Newer Copy');
  assert.equal('body' in byId.get('2930008'), false);
  assert.equal('image' in byId.get('2930008'), false);
  assert.deepEqual(Object.keys(byId.get('2930008')).sort(), [
    'author',
    'forumId',
    'forumLabel',
    'id',
    'lastActivityAt',
    'prefix',
    'slug',
    'startedAt',
    'title',
  ]);
});

test('import merges with newer local data, prunes expired threads and stores meta', async () => {
  await withDb(async (db) => {
    const sharedOlder = regressionThread({
      id: '2943001',
      slug: 'local-thread',
      title: 'Shared Older Title',
      lastActivityAt: FIXED_NOW - 10 * api.DAY_MS,
      startedAt: FIXED_NOW - 20 * api.DAY_MS,
    });
    const localNewer = regressionThread({
      id: '2943001',
      slug: 'local-thread',
      title: 'Local Newer Title',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
      startedAt: FIXED_NOW - 20 * api.DAY_MS,
    });
    const expired = makeThread({
      id: '2943003',
      slug: 'expired-local',
      title: 'Expired Local Thread',
      lastActivityAt: FIXED_NOW - 200 * api.DAY_MS,
    });
    await api.upsertThreads(db, [localNewer, expired]);

    const payload = makeSharedIndex([sharedOlder, regressionThread()]);
    const summary = await api.importSharedIndex(db, payload, { now: FIXED_NOW });
    assert.equal(summary.accepted, 2);
    assert.equal(summary.received, 2);
    assert.equal(summary.skipped, 0);
    assert.equal(summary.inserted, 1);
    assert.equal(summary.pruned, 1);
    assert.equal(summary.generatedAt, payload.generatedAt);

    const records = await api.getAllThreads(db);
    assert.deepEqual(records.map((thread) => thread.id).sort(), ['2938029', '2943001']);
    assert.equal(records.find((thread) => thread.id === '2943001').title, 'Local Newer Title');

    await api.setMeta(db, 'sample', { value: 1 });
    assert.deepEqual(await api.getMeta(db, 'sample'), { value: 1 });
    await api.deleteMeta(db, 'sample');
    assert.equal(await api.getMeta(db, 'sample', 'missing'), 'missing');
  });
});

test('resolveSharedIndexUrl accepts only HTTPS and lets localStorage override the default', () => {
  const storageWith = (value) => ({
    getItem: (key) => (key === api.SHARED_INDEX_URL_STORAGE_KEY ? value : null),
  });
  const throwingStorage = {
    getItem: () => {
      throw new Error('storage disabled');
    },
  };

  assert.match(api.SHARED_INDEX_URL, /^https:\/\/raw\.githubusercontent\.com\/Powerbock\/kitty-kats-search\/gh-pages\//);
  assert.equal(api.resolveSharedIndexUrl(null), api.SHARED_INDEX_URL);
  assert.equal(api.resolveSharedIndexUrl(storageWith('')), api.SHARED_INDEX_URL);
  assert.equal(
    api.resolveSharedIndexUrl(storageWith('https://index.example.org/kk-title-index.json.gz')),
    'https://index.example.org/kk-title-index.json.gz',
  );
  assert.equal(api.resolveSharedIndexUrl(storageWith('http://index.example.org/kk-title-index.json')), '');
  assert.equal(api.resolveSharedIndexUrl(storageWith('not a url')), '');
  assert.equal(api.resolveSharedIndexUrl(throwingStorage), api.SHARED_INDEX_URL);
});

test('decodes plain and gzip-compressed shared indexes', async () => {
  const payload = makeSharedIndex([regressionThread()]);
  const json = JSON.stringify(payload);
  const fromPlain = await api.decodeIndexBytes(new TextEncoder().encode(json));
  assert.deepEqual(fromPlain, payload);

  const gzip = gzipSync(Buffer.from(json, 'utf8'));
  const fromGzip = await api.decodeIndexBytes(new Uint8Array(gzip));
  assert.deepEqual(fromGzip, payload);

  await assert.rejects(
    () => api.decodeIndexBytes(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00])),
    /decode/i,
  );
  await assert.rejects(() => api.decodeIndexBytes('not binary'), /binary/);
});

test('refreshSharedIndex imports over HTTPS, caches by TTL and uses no credentials', async () => {
  await withDb(async (db) => {
    const payload = makeSharedIndex([regressionThread()]);
    const bytes = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(payload))));
    const url = 'https://index.example.org/kk-title-index.json.gz';
    const calls = [];
    const fetchImpl = async (requestUrl, options) => {
      calls.push({ url: requestUrl, options });
      return binaryResponse(bytes, { url });
    };

    const first = await api.refreshSharedIndex(db, { fetchImpl, url, now: FIXED_NOW });
    assert.equal(first.status, 'imported');
    assert.equal(first.accepted, 1);
    assert.equal(first.inserted, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, url);
    assert.equal(calls[0].options.credentials, 'omit');
    assert.equal(calls[0].options.mode, 'cors');
    assert.deepEqual((await api.getAllThreads(db)).map((thread) => thread.id), [REGRESSION_ID]);
    assert.equal((await api.getMeta(db, 'sharedImport')).source, url);

    const fresh = await api.refreshSharedIndex(db, {
      fetchImpl,
      url,
      now: FIXED_NOW + 60 * 60 * 1000,
    });
    assert.equal(fresh.status, 'fresh');
    assert.equal(calls.length, 1);

    const forced = await api.refreshSharedIndex(db, {
      fetchImpl,
      url,
      now: FIXED_NOW + 60 * 60 * 1000,
      force: true,
    });
    assert.equal(forced.status, 'imported');
    assert.equal(calls.length, 2);

    const otherUrl = 'https://cdn.example.org/another-index.json';
    const plain = new TextEncoder().encode(JSON.stringify(makeSharedIndex([makeThread({ id: '2944001', slug: 'other-index-thread', title: 'Other Index Thread' })])));
    const otherFetch = async (requestUrl, options) => {
      calls.push({ url: requestUrl, options });
      return binaryResponse(plain, { url: requestUrl });
    };
    const switched = await api.refreshSharedIndex(db, {
      fetchImpl: otherFetch,
      url: otherUrl,
      now: FIXED_NOW + 2 * 60 * 60 * 1000,
    });
    assert.equal(switched.status, 'imported');
    assert.equal(calls.length, 3);
    assert.equal(calls[2].url, otherUrl);
  });
});

test('refreshSharedIndex falls back gracefully and keeps local data on failure', async () => {
  await withDb(async (db) => {
    await api.upsertThreads(db, [regressionThread()]);
    const url = 'https://index.example.org/kk-title-index.json.gz';

    const disabled = await api.refreshSharedIndex(db, { fetchImpl: async () => { throw new Error('must not fetch'); }, url: '', now: FIXED_NOW });
    assert.equal(disabled.status, 'disabled');

    const insecure = await api.refreshSharedIndex(db, { fetchImpl: async () => { throw new Error('must not fetch'); }, url: 'http://index.example.org/index.json', now: FIXED_NOW });
    assert.equal(insecure.status, 'error');
    assert.equal(insecure.error, 'https-required');

    let fetchCalls = 0;
    const networkFailure = await api.refreshSharedIndex(db, {
      fetchImpl: async () => { fetchCalls += 1; throw new TypeError('Failed to fetch'); },
      url,
      now: FIXED_NOW,
    });
    assert.equal(networkFailure.status, 'error');
    assert.equal(networkFailure.error, 'network');
    assert.equal(fetchCalls, 1);
    assert.deepEqual((await api.getAllThreads(db)).map((thread) => thread.id), [REGRESSION_ID]);

    const backoff = await api.refreshSharedIndex(db, {
      fetchImpl: async () => { fetchCalls += 1; return binaryResponse(new Uint8Array()); },
      url,
      now: FIXED_NOW + 60 * 1000,
    });
    assert.equal(backoff.status, 'backoff');
    assert.equal(fetchCalls, 1);

    const httpError = await api.refreshSharedIndex(db, {
      fetchImpl: async () => { fetchCalls += 1; return binaryResponse(new Uint8Array(), { status: 404 }); },
      url,
      now: FIXED_NOW + 16 * 60 * 1000,
    });
    assert.equal(httpError.status, 'error');
    assert.equal(httpError.error, 'http-404');
    assert.equal(fetchCalls, 2);

    const invalidJson = await api.refreshSharedIndex(db, {
      fetchImpl: async () => binaryResponse(new TextEncoder().encode('{not json')),
      url,
      now: FIXED_NOW + 32 * 60 * 1000,
    });
    assert.equal(invalidJson.status, 'error');
    assert.equal(invalidJson.error, 'decode');

    const wrongPayload = await api.refreshSharedIndex(db, {
      fetchImpl: async () => binaryResponse(new TextEncoder().encode(JSON.stringify({ format: 'wrong' }))),
      url,
      now: FIXED_NOW + 48 * 60 * 1000,
    });
    assert.equal(wrongPayload.status, 'error');
    assert.equal(wrongPayload.error, 'invalid-index');

    assert.deepEqual((await api.getAllThreads(db)).map((thread) => thread.id), [REGRESSION_ID]);
  });
});

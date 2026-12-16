import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  api,
  FIXED_NOW,
  binaryResponse,
  fixture,
  htmlResponse,
  makeIdb,
  makeThread,
  uniqueDbName,
} from './helpers.js';

const DOMParserImpl = new JSDOM('').window.DOMParser;

function newPostsPage({ nextHref = '', items }) {
  return `<!DOCTYPE html><html><head><title>New posts | Kitty Kats Forum</title></head><body>
    <div class="p-body-pageContent"><div class="block"><div class="structItemContainer">${items}</div></div>
    ${nextHref ? `<div class="pageNav"><a href="${nextHref}" class="pageNav-jump pageNav-jump--next">Next</a></div>` : ''}
    </div></body></html>`;
}

function threadItem({ id, slug, title, forumId, forumLabel, latest, start = latest, prefix = '', author = 'Poster' }) {
  return `<div class="structItem structItem--thread js-threadListItem-${id}" data-author="${author}">
    <div class="structItem-cell structItem-cell--main">
      <div class="structItem-title">
        ${prefix ? `<a href="/forums/x.${forumId}/?prefix_id=1" class="labelLink"><span class="label label--primary">${prefix}</span></a>` : ''}
        <a href="/threads/${slug}.${id}/" class="structItem-title" data-tp-primary="on">${title}</a>
      </div>
      <div class="structItem-minor"><ul class="structItem-parts">
        <li><a href="/members/poster.1/" class="username">${author}</a></li>
        <li class="structItem-startDate"><a href="/threads/${slug}.${id}/"><time class="u-dt" datetime="${new Date(start).toISOString()}">start</time></a></li>
        ${forumId ? `<li><a href="/forums/x.${forumId}/">${forumLabel}</a></li>` : ''}
      </ul></div>
    </div>
    <div class="structItem-cell structItem-cell--latest"><a href="/threads/${slug}.${id}/latest"><time class="structItem-latestDate u-dt" datetime="${new Date(latest).toISOString()}">latest</time></a></div>
  </div>`;
}

async function withDb(run) {
  const idb = makeIdb();
  const db = await api.openDatabase(idb, uniqueDbName());
  try {
    return await run(db);
  } finally {
    db.close();
  }
}

test('incremental New posts sync follows pages, filters private forums and throttles requests', async () => {
  await withDb(async (db) => {
    const pageTwoUrl = 'https://kitty-kats.net/whats-new/posts/823148/page-2';
    const pageTwo = newPostsPage({
      items: threadItem({
        id: '2936000',
        slug: 'page-two-thread',
        title: 'Page Two Thread About Angels',
        forumId: 235,
        forumLabel: 'Amateur Pictures',
        latest: Date.parse('2026-12-16T07:00:00Z'),
      }),
    });
    const requests = [];
    const delays = [];
    const fetchImpl = async (url, options) => {
      requests.push({ url, options });
      if (url === 'https://kitty-kats.net/whats-new/posts/') {
        return htmlResponse(fixture('new-posts.html'), {
          url: 'https://kitty-kats.net/whats-new/posts/823148/',
        });
      }
      if (url === pageTwoUrl) {
        return htmlResponse(pageTwo, { url: pageTwoUrl });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    const result = await api.syncNewPosts(db, {
      fetchImpl,
      now: FIXED_NOW,
      DOMParserImpl,
      sleep: async (ms) => { delays.push(ms); },
    });

    assert.equal(result.status, 'updated');
    assert.equal(result.pages, 2);
    assert.equal(result.parsed, 4);
    assert.equal(result.accepted, 4);
    assert.equal(result.pruned, 0);
    assert.equal(result.nextAllowedAt, FIXED_NOW + 15 * 60 * 1000);
    assert.deepEqual(requests.map((request) => request.url), [
      'https://kitty-kats.net/whats-new/posts/',
      pageTwoUrl,
    ]);
    assert.equal(requests[0].options.credentials, 'same-origin');
    assert.equal(requests[1].options.credentials, 'same-origin');
    assert.deepEqual(delays, [750]);

    const records = await api.getAllThreads(db);
    assert.deepEqual(records.map((thread) => thread.id).sort(), ['2933891', '2935699', '2936000', '2938029']);
    assert.equal(records.find((thread) => thread.id === '2938029').prefix, 'MPL Studios');
    assert.equal(records.some((thread) => thread.id === '2935000'), false);

    const throttled = await api.syncNewPosts(db, {
      fetchImpl,
      now: FIXED_NOW + 5 * 60 * 1000,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(throttled.status, 'throttled');
    assert.equal(requests.length, 2);

    const afterThrottle = await api.syncNewPosts(db, {
      fetchImpl,
      now: FIXED_NOW + 15 * 60 * 1000,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(afterThrottle.status, 'updated');
    assert.equal(requests.length, 4);
  });
});

test('sync stops at the 180-day activity boundary and prunes expired local records', async () => {
  await withDb(async (db) => {
    const oldActivity = FIXED_NOW - 181 * api.DAY_MS;
    await api.upsertThreads(db, [makeThread({
      id: '2945000',
      slug: 'expired-local-thread',
      title: 'Expired Local Thread',
      lastActivityAt: oldActivity,
    })]);

    const html = newPostsPage({
      nextHref: '/whats-new/posts/823148/page-2',
      items: [
        threadItem({
          id: '2936100',
          slug: 'recent-public-thread',
          title: 'Recent Public Thread',
          forumId: 118,
          forumLabel: 'Amateur Movies',
          latest: FIXED_NOW - 60 * 1000,
        }),
        threadItem({
          id: '2936101',
          slug: 'old-public-thread',
          title: 'Old Public Thread',
          forumId: 118,
          forumLabel: 'Amateur Movies',
          latest: oldActivity,
        }),
      ].join(''),
    });
    const requests = [];
    const fetchImpl = async (url) => {
      requests.push(url);
      return htmlResponse(html, { url: 'https://kitty-kats.net/whats-new/posts/823148/' });
    };

    const result = await api.syncNewPosts(db, {
      fetchImpl,
      now: FIXED_NOW,
      pageDelayMs: 0,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(result.status, 'updated');
    assert.equal(result.pages, 1);
    assert.equal(result.pruned, 1);
    assert.deepEqual(requests, ['https://kitty-kats.net/whats-new/posts/']);
    assert.deepEqual((await api.getAllThreads(db)).map((thread) => thread.id), ['2936100']);
  });
});

test('stops paging when the next page is foreign or absent', async () => {
  await withDb(async (db) => {
    const html = newPostsPage({
      nextHref: 'https://example.org/whats-new/posts/page-2',
      items: threadItem({
        id: '2936200',
        slug: 'foreign-next-thread',
        title: 'Foreign Next Thread',
        forumId: 235,
        forumLabel: 'Amateur Pictures',
        latest: FIXED_NOW - 1000,
      }),
    });
    const requests = [];
    const result = await api.syncNewPosts(db, {
      fetchImpl: async (url) => {
        requests.push(url);
        return htmlResponse(html, { url: 'https://kitty-kats.net/whats-new/posts/823148/' });
      },
      now: FIXED_NOW,
      pageDelayMs: 0,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(result.status, 'updated');
    assert.equal(result.pages, 1);
    assert.equal(requests.length, 1);
  });
});

test('a Cloudflare challenge stops the update, backs off and keeps already synced threads', async () => {
  await withDb(async (db) => {
    const pageTwoUrl = 'https://kitty-kats.net/whats-new/posts/823148/page-2';
    const requests = [];
    const fetchImpl = async (url) => {
      requests.push(url);
      if (requests.length === 1) {
        return htmlResponse(fixture('new-posts.html'), {
          url: 'https://kitty-kats.net/whats-new/posts/823148/',
        });
      }
      return htmlResponse(fixture('cloudflare-challenge.html'), { url: pageTwoUrl });
    };

    const result = await api.syncNewPosts(db, {
      fetchImpl,
      now: FIXED_NOW,
      pageDelayMs: 0,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(result.status, 'error');
    assert.equal(result.error, 'challenge');
    assert.equal(result.pages, 1);
    assert.equal(result.accepted, 3);
    assert.equal(result.nextAllowedAt, FIXED_NOW + 60 * 60 * 1000);
    assert.deepEqual(requests, ['https://kitty-kats.net/whats-new/posts/', pageTwoUrl]);

    const records = await api.getAllThreads(db);
    assert.deepEqual(records.map((thread) => thread.id).sort(), ['2933891', '2935699', '2938029']);
    const meta = await api.getMeta(db, 'newPostsSync');
    assert.equal(meta.lastError, 'challenge');
    assert.equal(meta.lastSuccessAt, FIXED_NOW);

    const throttled = await api.syncNewPosts(db, {
      fetchImpl,
      now: FIXED_NOW + 30 * 60 * 1000,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(throttled.status, 'throttled');
    assert.equal(requests.length, 2);
  });
});

test('HTTP and network failures use short retry backoff instead of retrying in a loop', async () => {
  await withDb(async (db) => {
    let calls = 0;
    const blocked = await api.syncNewPosts(db, {
      fetchImpl: async () => {
        calls += 1;
        return binaryResponse(new Uint8Array(), { status: 403 });
      },
      now: FIXED_NOW,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(blocked.status, 'error');
    assert.equal(blocked.error, 'challenge');
    assert.equal(calls, 1);
    assert.equal(blocked.nextAllowedAt, FIXED_NOW + 60 * 60 * 1000);

    await api.deleteMeta(db, 'newPostsSync');
    const serverError = await api.syncNewPosts(db, {
      fetchImpl: async () => {
        calls += 1;
        return binaryResponse(new Uint8Array(), { status: 500 });
      },
      now: FIXED_NOW,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(serverError.status, 'error');
    assert.equal(serverError.error, 'http-500');
    assert.equal(serverError.nextAllowedAt, FIXED_NOW + 15 * 60 * 1000);

    await api.deleteMeta(db, 'newPostsSync');
    const network = await api.syncNewPosts(db, {
      fetchImpl: async () => {
        calls += 1;
        throw new TypeError('offline');
      },
      now: FIXED_NOW,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(network.status, 'error');
    assert.equal(network.error, 'network');
    assert.equal(calls, 3);
  });
});

test('reports a parser failure without throwing and sets retry backoff', async () => {
  await withDb(async (db) => {
    const result = await api.syncNewPosts(db, {
      fetchImpl: async () => htmlResponse('<html><body></body></html>'),
      now: FIXED_NOW,
      DOMParserImpl: null,
      sleep: async () => {},
    });
    assert.equal(result.status, 'error');
    assert.equal(result.error, 'parser');
    assert.ok(result.nextAllowedAt > FIXED_NOW);
  });
});

test('public forum scan visits allowlisted forums, keeps recent threads and is throttled', async () => {
  await withDb(async (db) => {
    const allowedForums = {
      15: 'Picture (Thumbs) Posts & RAR-files',
      54: 'Kitty-Kats *TOP*-Models (Pictures & Videos)',
      118: 'Amateur Movies',
    };
    const requests = [];
    const delays = [];
    const progress = [];
    const fetchImpl = async (url) => {
      requests.push(url);
      const forumId = Number(/\/forums\/(\d+)\/$/.exec(url)[1]);
      const html = newPostsPage({
        items: [
          threadItem({
            id: String(2950000 + forumId),
            slug: `forum-${forumId}-recent`,
            title: `Recent Thread ${forumId}`,
            forumId: 0,
            latest: FIXED_NOW - forumId * 1000,
          }),
          threadItem({
            id: String(2960000 + forumId),
            slug: `forum-${forumId}-old`,
            title: `Old Thread ${forumId}`,
            forumId: 0,
            latest: FIXED_NOW - 181 * api.DAY_MS,
          }),
        ].join(''),
      });
      return htmlResponse(html, { url });
    };

    const result = await api.scanPublicForums(db, {
      fetchImpl,
      now: FIXED_NOW,
      allowedForums,
      DOMParserImpl,
      pageDelayMs: 100,
      sleep: async (ms) => { delays.push(ms); },
      onProgress: async (value) => { progress.push(value); },
    });
    assert.equal(result.status, 'updated');
    assert.equal(result.scanned, 3);
    assert.equal(result.total, 3);
    assert.equal(result.accepted, 3);
    assert.equal(result.pruned, 0);
    assert.equal(result.nextAllowedAt, FIXED_NOW + 24 * 60 * 60 * 1000);
    assert.deepEqual(requests, [
      'https://kitty-kats.net/forums/15/',
      'https://kitty-kats.net/forums/54/',
      'https://kitty-kats.net/forums/118/',
    ]);
    assert.deepEqual(delays, [100, 100]);
    assert.deepEqual(progress, [{ scanned: 3, total: 3, accepted: 3 }]);

    const records = await api.getAllThreads(db);
    assert.deepEqual(records.map((thread) => thread.id).sort(), ['2950015', '2950054', '2950118']);
    assert.equal(records.find((thread) => thread.id === '2950015').forumLabel, 'Picture (Thumbs) Posts & RAR-files');
    assert.equal(records.find((thread) => thread.id === '2950054').forumId, 54);
    assert.equal(records.some((thread) => thread.id.startsWith('2960')), false, 'expired threads are not stored');

    const throttled = await api.scanPublicForums(db, {
      fetchImpl,
      now: FIXED_NOW + 60 * 1000,
      allowedForums,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(throttled.status, 'throttled');
    assert.equal(requests.length, 3);

    const forced = await api.scanPublicForums(db, {
      fetchImpl,
      now: FIXED_NOW + 60 * 1000,
      allowedForums,
      DOMParserImpl,
      force: true,
      pageDelayMs: 0,
      sleep: async () => {},
    });
    assert.equal(forced.status, 'updated');
    assert.equal(requests.length, 6);

    const nextDay = FIXED_NOW + 24 * 60 * 60 * 1000 + 61 * 1000;
    const refreshed = await api.scanPublicForums(db, {
      fetchImpl,
      now: nextDay,
      allowedForums,
      DOMParserImpl,
      pageDelayMs: 0,
      sleep: async () => {},
    });
    assert.equal(refreshed.status, 'updated');
    assert.equal(refreshed.nextAllowedAt, nextDay + 24 * 60 * 60 * 1000);
  });
});

test('public forum scan stops on a challenge, keeps earlier forums and backs off', async () => {
  await withDb(async (db) => {
    const allowedForums = {
      15: 'Picture (Thumbs) Posts & RAR-files',
      54: 'Kitty-Kats *TOP*-Models (Pictures & Videos)',
      118: 'Amateur Movies',
    };
    const requests = [];
    const fetchImpl = async (url) => {
      requests.push(url);
      if (requests.length === 1) {
        const html = newPostsPage({
          items: threadItem({
            id: '2950015',
            slug: 'forum-15-recent',
            title: 'Recent Thread 15',
            forumId: 0,
            latest: FIXED_NOW - 1000,
          }),
        });
        return htmlResponse(html, { url });
      }
      return htmlResponse(fixture('cloudflare-challenge.html'), { url });
    };

    const result = await api.scanPublicForums(db, {
      fetchImpl,
      now: FIXED_NOW,
      allowedForums,
      DOMParserImpl,
      pageDelayMs: 0,
      sleep: async () => {},
    });
    assert.equal(result.status, 'error');
    assert.equal(result.error, 'challenge');
    assert.equal(result.scanned, 1);
    assert.equal(result.accepted, 1);
    assert.equal(result.nextAllowedAt, FIXED_NOW + 60 * 60 * 1000);
    assert.deepEqual(requests, [
      'https://kitty-kats.net/forums/15/',
      'https://kitty-kats.net/forums/54/',
    ]);
    assert.deepEqual((await api.getAllThreads(db)).map((thread) => thread.id), ['2950015']);
    assert.equal((await api.getMeta(db, 'forumScan')).lastError, 'challenge');

    const throttled = await api.scanPublicForums(db, {
      fetchImpl,
      now: FIXED_NOW + 30 * 60 * 1000,
      allowedForums,
      DOMParserImpl,
      sleep: async () => {},
    });
    assert.equal(throttled.status, 'throttled');
    assert.equal(requests.length, 2);
  });
});

test('public forum scan treats HTTP 403 and network errors as short backoff failures', async () => {
  await withDb(async (db) => {
    const allowedForums = { 15: 'Picture (Thumbs) Posts & RAR-files' };
    const blocked = await api.scanPublicForums(db, {
      fetchImpl: async () => binaryResponse(new Uint8Array(), { status: 403 }),
      now: FIXED_NOW,
      allowedForums,
      DOMParserImpl,
      pageDelayMs: 0,
      sleep: async () => {},
    });
    assert.equal(blocked.status, 'error');
    assert.equal(blocked.error, 'challenge');
    assert.equal(blocked.nextAllowedAt, FIXED_NOW + 60 * 60 * 1000);

    await api.deleteMeta(db, 'forumScan');
    const network = await api.scanPublicForums(db, {
      fetchImpl: async () => { throw new TypeError('offline'); },
      now: FIXED_NOW,
      allowedForums,
      DOMParserImpl,
      pageDelayMs: 0,
      sleep: async () => {},
    });
    assert.equal(network.status, 'error');
    assert.equal(network.error, 'network');
    assert.equal(network.nextAllowedAt, FIXED_NOW + 30 * 60 * 1000);
  });
});

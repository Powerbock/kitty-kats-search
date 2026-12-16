import test from 'node:test';
import assert from 'node:assert/strict';
import { api, fixtureDom, htmlDom, fixture, FIXED_NOW } from './helpers.js';

test('parses a public forum thread list with titles, prefix, author, dates and forum', () => {
  const dom = fixtureDom('forum-thread-list.html', 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/');
  const threads = api.parseThreadList(dom.window.document, {
    defaultForum: { id: 15, label: 'Picture (Thumbs) Posts & RAR-files' },
  });

  assert.equal(threads.length, 3);
  assert.deepEqual(threads[0], {
    id: '2938029',
    slug: 'stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026',
    title: 'Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)',
    prefix: 'MPL Studios',
    author: 'Allin',
    startedAt: Date.parse('2026-12-16T08:23:29+0000'),
    lastActivityAt: Date.parse('2026-12-16T08:23:29+0000'),
    forumId: 15,
    forumLabel: 'Picture (Thumbs) Posts & RAR-files',
  });

  assert.equal(threads[1].id, '2938000');
  assert.equal(threads[1].prefix, 'MetArt');
  assert.equal(threads[1].author, 'MartinKoz');
  assert.equal(threads[1].startedAt, Date.parse('2026-12-15T12:00:00+0000'));
  assert.equal(threads[1].lastActivityAt, Date.parse('2026-12-15T18:30:00+0000'));

  assert.equal(threads[2].id, '2900001');
  assert.equal(threads[2].prefix, '');
  assert.equal(threads[2].lastActivityAt, Date.parse('2025-12-02T10:00:00+0000'));
});

test('only stores the documented public metadata fields', () => {
  const dom = fixtureDom('forum-thread-list.html', 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/');
  const [thread] = api.parseThreadList(dom.window.document, { defaultForum: { id: 15 } });
  assert.deepEqual(Object.keys(thread).sort(), [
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
  assert.equal(JSON.stringify(thread).includes('avatar'), false);
});

test('never indexes threads when the default forum is not public', () => {
  const dom = fixtureDom('forum-thread-list.html', 'https://kitty-kats.net/forums/the-twilight-zone.300/');
  assert.deepEqual(api.parseThreadList(dom.window.document, { defaultForum: { id: 300 } }), []);
  assert.deepEqual(api.parseThreadList(dom.window.document, { defaultForum: { id: 999999 } }), []);
  assert.deepEqual(api.parseThreadList(dom.window.document), []);
});

test('parses New posts items only for allowlisted public forums', () => {
  const dom = fixtureDom('new-posts.html', 'https://kitty-kats.net/whats-new/posts/823148/');
  const threads = api.parseThreadList(dom.window.document, { defaultForum: null });
  assert.deepEqual(threads.map((thread) => thread.id), ['2935699', '2933891', '2938029']);

  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  assert.equal(byId.get('2935699').forumId, 118);
  assert.equal(byId.get('2935699').forumLabel, 'Amateur Movies');
  assert.equal(byId.get('2938029').prefix, 'MPL Studios');
  assert.equal(byId.get('2938029').forumId, 15);
  assert.equal(byId.get('2938029').author, 'Allin');
  assert.equal(byId.has('2935000'), false, 'Members Only thread must be skipped');
  assert.equal(byId.has('2935001'), false, 'Unknown forum must be skipped');
});

test('reads Unix data-time when no datetime attribute is present', () => {
  const dom = htmlDom(`
    <div class="structItem structItem--thread" data-author="Fallback">
      <div class="structItem-title">
        <a href="/threads/fallback-thread.2937000/" class="structItem-title">Fallback Thread</a>
      </div>
      <ul class="structItem-parts">
        <li class="structItem-startDate"><time data-time="1797000000">Start</time></li>
        <li><a href="/forums/amateur-pictures.235/">Amateur Pictures</a></li>
      </ul>
    </div>
  `);
  const [thread] = api.parseThreadList(dom.window.document);
  assert.equal(thread.id, '2937000');
  assert.equal(thread.startedAt, 1797000000 * 1000);
  assert.equal(thread.lastActivityAt, 1797000000 * 1000);
  assert.equal(thread.author, 'Fallback');
  assert.equal(thread.forumId, 235);
});

test('detects and refuses Cloudflare challenge pages', () => {
  const dom = fixtureDom('cloudflare-challenge.html', 'https://kitty-kats.net/whats-new/posts/');
  assert.equal(api.detectChallenge(dom.window.document), true);
  assert.deepEqual(api.parseThreadList(dom.window.document), []);
  assert.equal(api.findNextPageUrl(dom.window.document, 'https://kitty-kats.net/whats-new/posts/'), null);

  const normal = fixtureDom('new-posts.html', 'https://kitty-kats.net/whats-new/posts/823148/');
  assert.equal(api.detectChallenge(normal.window.document), false);
  assert.ok(fixture('new-posts.html').includes('New posts'));
});

test('resolves same-origin next pages and rejects foreign ones', () => {
  const dom = fixtureDom('new-posts.html', 'https://kitty-kats.net/whats-new/posts/823148/');
  assert.equal(
    api.findNextPageUrl(dom.window.document, 'https://kitty-kats.net/whats-new/posts/823148/'),
    'https://kitty-kats.net/whats-new/posts/823148/page-2',
  );

  const forumDom = fixtureDom('forum-thread-list.html', 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/');
  assert.equal(
    api.findNextPageUrl(forumDom.window.document, 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/'),
    'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/page-2',
  );

  const foreign = htmlDom('<html><body><a class="pageNav-jump--next" href="https://example.org/page-2">Next</a></body></html>');
  assert.equal(api.findNextPageUrl(foreign.window.document, 'https://kitty-kats.net/whats-new/posts/823148/'), null);

  const none = htmlDom('<html><body><div class="pageNav"></div></body></html>');
  assert.equal(api.findNextPageUrl(none.window.document, 'https://kitty-kats.net/whats-new/posts/823148/'), null);
});

test('parser output can be filtered by the 180-day window', () => {
  const dom = fixtureDom('forum-thread-list.html', 'https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/');
  const threads = api.parseThreadList(dom.window.document, { defaultForum: { id: 15 } });
  assert.deepEqual(
    threads.filter((thread) => api.isWithinWindow(thread, FIXED_NOW)).map((thread) => thread.id),
    ['2938029', '2938000'],
  );
});

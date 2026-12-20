import test from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  REGRESSION_URL,
  makeThread,
  regressionThread,
} from './helpers.js';

test('normalizes case, accents, punctuation, hyphens and apostrophes', () => {
  assert.equal(
    api.normalizeText('  Stefani – Undercover Angel 2: 79 pictures — hi-res (16 Dec, 2026)  '),
    'stefani undercover angel 2 79 pictures hi res 16 dec 2026',
  );
  assert.equal(api.normalizeText('Café Naïve déjà vu'), 'cafe naive deja vu');
  assert.equal(api.normalizeText("Don't stop"), 'dont stop');
  assert.equal(api.normalizeText('ÜBER-MODEL_2026'), 'uber model 2026');
});

test('tokenizes titles and drops only the configured stop words', () => {
  assert.deepEqual(
    api.tokenizeTitle('Stefani with Angel and Mit und Models'),
    ['stefani', 'angel', 'models'],
  );
  assert.deepEqual(api.tokenizeTitle('and und with mit'), []);
  assert.deepEqual(api.tokenizeTitle('   '), []);
});

test('stop words are ignored when matching titles', () => {
  const thread = regressionThread();
  const results = api.searchThreads([thread], 'stefani with und angel and mit', { now: FIXED_NOW });
  assert.equal(results.length, 1);
  assert.equal(results[0].thread.id, REGRESSION_ID);
});

test('all non-stopword query tokens are required', () => {
  const threads = [
    regressionThread(),
    makeThread({ id: '2930002', slug: 'other-thread', title: 'Other Stefani Angel Set' }),
  ];

  assert.equal(api.searchThreads(threads, 'stefani angel', { now: FIXED_NOW }).length, 2);
  assert.deepEqual(
    api.searchThreads(threads, 'stefani missing', { now: FIXED_NOW }).map((result) => result.thread.id),
    [],
  );
  assert.deepEqual(api.searchThreads(threads, 'undercover stefani', { now: FIXED_NOW }).map((result) => result.thread.id), [REGRESSION_ID]);
  assert.deepEqual(api.searchThreads(threads, 'stef', { now: FIXED_NOW }), []);
  assert.deepEqual(api.searchThreads(threads, 'and with mit', { now: FIXED_NOW }), []);
  assert.deepEqual(api.searchThreads(threads, '', { now: FIXED_NOW }), []);
});

test('matches accent-insensitively and treats hyphens as separators', () => {
  const threads = [
    makeThread({ id: '2930010', slug: 'cafe-thread', title: 'Café Naïve - hi-res set' }),
  ];
  assert.equal(api.searchThreads(threads, 'cafe naive', { now: FIXED_NOW }).length, 1);
  assert.equal(api.searchThreads(threads, 'hi res', { now: FIXED_NOW }).length, 1);
  assert.equal(api.searchThreads(threads, 'hires', { now: FIXED_NOW }).length, 0);
});

test('exact title and full phrase matches outrank newer scattered matches', () => {
  const threads = [
    makeThread({
      id: '2940001',
      slug: 'exact-title',
      title: 'Stefani Undercover Angel',
      lastActivityAt: FIXED_NOW - 150 * api.DAY_MS,
    }),
    makeThread({
      id: '2940002',
      slug: 'long-phrase',
      title: 'Stefani Undercover Angel 2 - 79 pictures',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    }),
    makeThread({
      id: '2940003',
      slug: 'scattered',
      title: 'Stefani Set Undercover Angel Collection',
      lastActivityAt: FIXED_NOW - 2 * api.DAY_MS,
    }),
    makeThread({
      id: '2940004',
      slug: 'missing-token',
      title: 'Stefani Undercover Collection',
      lastActivityAt: FIXED_NOW,
    }),
  ];

  const results = api.searchThreads(threads, 'stefani undercover angel', { now: FIXED_NOW, sortMode: 'relevance' });
  assert.deepEqual(results.map((result) => result.thread.id), ['2940001', '2940002', '2940003']);
  assert.ok(results[0].score > results[1].score);
  assert.ok(results[1].score > results[2].score);
});

test('newer activity breaks ties between otherwise equal matches', () => {
  const threads = [
    makeThread({
      id: '2940010',
      slug: 'angel-set-a',
      title: 'Angel Set A',
      lastActivityAt: FIXED_NOW - 30 * api.DAY_MS,
    }),
    makeThread({
      id: '2940011',
      slug: 'angel-set-b',
      title: 'Angel Set B',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    }),
  ];

  const results = api.searchThreads(threads, 'angel set', { now: FIXED_NOW });
  assert.deepEqual(results.map((result) => result.thread.id), ['2940011', '2940010']);
});

test('newest is the default and sorts by last activity even when older titles start with the query', () => {
  const threads = [
    makeThread({
      id: '2940030',
      slug: 'clover-starter',
      title: 'Clover - Older Starter Match',
      lastActivityAt: FIXED_NOW - 20 * api.DAY_MS,
    }),
    makeThread({
      id: '2940031',
      slug: 'katya-clover',
      title: 'Katya Clover - Newer Match',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    }),
  ];
  const defaultResults = api.searchThreads(threads, 'clover', { now: FIXED_NOW });
  assert.deepEqual(defaultResults.map((result) => result.thread.id), ['2940031', '2940030']);
  const newestResults = api.searchThreads(threads, 'clover', { now: FIXED_NOW, sortMode: 'newest' });
  assert.deepEqual(newestResults.map((result) => result.thread.id), ['2940031', '2940030']);
  const relevanceResults = api.searchThreads(threads, 'clover', { now: FIXED_NOW, sortMode: 'relevance' });
  assert.deepEqual(relevanceResults.map((result) => result.thread.id), ['2940030', '2940031']);
});

test('relevance compares proximity before recency and first token before recency', () => {
  const threads = [
    makeThread({
      id: '2940040',
      slug: 'far-new',
      title: 'alpha x x x x beta gamma',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    }),
    makeThread({
      id: '2940041',
      slug: 'near-old',
      title: 'alpha x beta gamma x',
      lastActivityAt: FIXED_NOW - 100 * api.DAY_MS,
    }),
  ];
  const results = api.searchThreads(threads, 'alpha beta gamma', { now: FIXED_NOW, sortMode: 'relevance' });
  assert.deepEqual(results.map((result) => result.thread.id), ['2940041', '2940040']);
});

test('forumFilter restricts matches to one allowlisted public forum', () => {
  const threads = [
    makeThread({ id: '2940060', slug: 'clover-forum-15', title: 'Clover Set In 15', forumId: 15, lastActivityAt: FIXED_NOW - api.DAY_MS }),
    makeThread({ id: '2940061', slug: 'clover-forum-118', title: 'Clover Set In 118', forumId: 118, lastActivityAt: FIXED_NOW - 2 * api.DAY_MS }),
  ];
  assert.deepEqual(
    api.searchThreads(threads, 'clover', { now: FIXED_NOW, forumFilter: '118' }).map((result) => result.thread.id),
    ['2940061'],
  );
  assert.deepEqual(
    api.searchThreads(threads, 'clover', { now: FIXED_NOW, forumFilter: 'all' }).map((result) => result.thread.id),
    ['2940060', '2940061'],
  );
  assert.deepEqual(
    api.searchThreads(threads, 'clover', { now: FIXED_NOW, forumFilter: '300' }).map((result) => result.thread.id),
    ['2940060', '2940061'],
  );
});

test('excludes threads outside the 180-day activity window and non-public forums', () => {
  const threads = [
    makeThread({
      id: '2940020',
      slug: 'too-old',
      title: 'Stale Angel Thread',
      lastActivityAt: FIXED_NOW - 180 * api.DAY_MS - 1,
    }),
    makeThread({
      id: '2940021',
      slug: 'at-cutoff',
      title: 'Cutoff Angel Thread',
      lastActivityAt: FIXED_NOW - 180 * api.DAY_MS,
    }),
    {
      ...makeThread({
        id: '2940022',
        slug: 'not-allowed',
        title: 'Private Angel Thread',
        lastActivityAt: FIXED_NOW,
      }),
      forumId: 300,
      forumLabel: 'The Twilight Zone',
    },
  ];

  const ids = api.searchThreads(threads, 'angel', { now: FIXED_NOW }).map((result) => result.thread.id);
  assert.deepEqual(ids, ['2940021']);
});

test('regression: stefani undercover angel finds thread 2938029 with its canonical URL', () => {
  const threads = [
    makeThread({ id: '2930001', slug: 'unrelated-thread', title: 'Completely Unrelated Title' }),
    regressionThread(),
  ];

  const results = api.searchThreads(threads, 'stefani undercover angel', { now: FIXED_NOW });
  assert.equal(results.length, 1);
  assert.equal(results[0].thread.id, '2938029');
  assert.equal(results[0].thread.title, 'Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)');
  assert.equal(api.buildThreadUrl(results[0].thread), REGRESSION_URL);
  assert.equal(
    api.buildThreadUrl(results[0].thread),
    'https://kitty-kats.net/threads/stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026.2938029/',
  );
});

test('thread URL helpers reject foreign origins and malformed paths', () => {
  assert.equal(api.buildThreadUrl({ id: '2938029', slug: 'valid-slug' }), 'https://kitty-kats.net/threads/valid-slug.2938029/');
  assert.equal(api.buildThreadUrl({ id: '2938029', slug: '' }), 'https://kitty-kats.net/threads/2938029/');
  assert.equal(api.buildThreadUrl({ id: 'not-a-number', slug: 'valid-slug' }), '');
  assert.equal(api.buildThreadUrl({ id: '2938029', slug: '../escape' }), '');
  assert.deepEqual(
    api.parseThreadUrl('/threads/stefani-undercover-angel.2938029/latest'),
    { id: '2938029', slug: 'stefani-undercover-angel' },
  );
  assert.equal(api.parseThreadUrl('https://example.org/threads/stefani.2938029/'), null);
  assert.equal(api.parseThreadUrl('/threads/not-a-thread/'), null);
});

test('public forum list covers the public content forums and excludes Members Only', () => {
  assert.equal(Object.keys(api.PUBLIC_FORUMS).length, 51);
  assert.equal(Object.prototype.hasOwnProperty.call(api.PUBLIC_FORUMS, '300'), false);
  assert.equal(api.PUBLIC_FORUMS[15], 'Picture (Thumbs) Posts & RAR-files');
  assert.equal(api.PUBLIC_FORUMS[54], 'Kitty-Kats *TOP*-Models (Pictures & Videos)');
});

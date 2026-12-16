import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  REGRESSION_SLUG,
  REGRESSION_TITLE,
  REGRESSION_URL,
  fixture,
} from './helpers.js';

const DOMParserImpl = new JSDOM('').window.DOMParser;

test('parseRssFeed extracts public thread metadata from the global feed and ignores post bodies', () => {
  const xml = fixture('rss-global.xml');
  const threads = api.parseRssFeed(xml, { DOMParserImpl });

  assert.equal(threads.length, 2);
  assert.deepEqual(threads.map((thread) => thread.id), [REGRESSION_ID, '2938070']);

  const stefani = threads[0];
  assert.equal(stefani.slug, REGRESSION_SLUG);
  assert.equal(stefani.title, REGRESSION_TITLE);
  assert.equal(stefani.author, 'Allin');
  assert.equal(stefani.prefix, '');
  assert.equal(stefani.forumId, 15);
  assert.equal(stefani.forumLabel, 'Picture (Thumbs) Posts & RAR-files');
  assert.equal(stefani.startedAt, Date.parse('2026-12-16T08:23:29Z'));
  assert.equal(stefani.lastActivityAt, Date.parse('2026-12-16T08:23:29Z'));
  assert.doesNotMatch(JSON.stringify(threads), /SECRET_POST_BODY_MARKER|Never indexed|Members Only Thread/);

  const matches = api.searchThreads(threads, 'stefani undercover angel', { now: FIXED_NOW });
  assert.equal(matches.length, 1);
  assert.equal(api.buildThreadUrl(matches[0].thread), REGRESSION_URL);
});

test('parseRssFeed uses the default forum for per-forum feeds without category elements', () => {
  const xml = fixture('rss-forum15.xml');
  const threads = api.parseRssFeed(xml, {
    defaultForum: { id: 15 },
    DOMParserImpl,
  });
  assert.equal(threads.length, 1);
  assert.equal(threads[0].id, REGRESSION_ID);
  assert.equal(threads[0].forumId, 15);
  assert.equal(threads[0].forumLabel, 'Picture (Thumbs) Posts & RAR-files');
  assert.equal(threads[0].author, 'Allin');
});

test('parseRssFeed rejects non-allowlisted forums, invalid XML and missing DOMParser', () => {
  const membersOnly = fixture('rss-global.xml').replace(/picture-thumbs-posts-rar-files\.15/g, 'the-twilight-zone.300').replace(/\.2938029/g, '.2999999').replace(/\.2938070/g, '.2999998');
  assert.deepEqual(api.parseRssFeed(membersOnly, { DOMParserImpl }), []);
  assert.deepEqual(api.parseRssFeed('<rss><channel><item>', { DOMParserImpl }), []);
  assert.deepEqual(api.parseRssFeed(fixture('rss-global.xml'), { DOMParserImpl: null }), []);
  assert.deepEqual(api.parseRssFeed('', { DOMParserImpl }), []);
});

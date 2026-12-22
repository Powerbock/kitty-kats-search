import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  REGRESSION_TITLE,
  REGRESSION_URL,
  binaryResponse,
  fixture,
  fixtureDom,
  htmlDom,
  htmlResponse,
  makeIdb,
  makeSharedIndex,
  makeThread,
  regressionThread,
  uniqueDbName,
} from './helpers.js';

async function seedDatabase(idb, dbName, threads) {
  const db = await api.openDatabase(idb, dbName);
  try {
    await api.upsertThreads(db, threads);
  } finally {
    db.close();
  }
}

const SEARCH_URL = 'https://kitty-kats.net/search/?q=stefani+undercover+angel';
const EMPTY_FORUM_HTML = '<!DOCTYPE html><html><head><title>Forum | Kitty Kats Forum</title></head><body><div class="p-body-pageContent"></div></body></html>';

async function until(check, timeoutMs = 1500) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = check();
    if (value) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for condition');
}

test('injects local results below the search form and leaves the native search page untouched', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui');
  await seedDatabase(idb, dbName, [
    regressionThread(),
    makeThread({ id: '2946000', slug: 'unrelated-thread', title: 'Unrelated Title' }),
  ]);

  const dom = fixtureDom('search-page.html', SEARCH_URL);
  const doc = dom.window.document;
  const pageContent = doc.querySelector('.p-body-pageContent');
  const originalForm = doc.querySelector('form.block');
  const originalFormHtml = originalForm.outerHTML;

  const result = await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });

  assert.equal(result.status, 'done');
  assert.equal(result.query, 'stefani undercover angel');
  assert.equal(result.total, 1);
  assert.equal(result.threadCount, 2);

  const block = doc.getElementById('kk-title-search-results');
  assert.ok(block, 'local results block exists');
  assert.equal(block.tagName, 'SECTION');
  assert.equal(block.classList.contains('block'), true);
  assert.equal(pageContent.children.length, 2);
  assert.equal(pageContent.children[0], originalForm);
  assert.equal(pageContent.children[1], block);
  assert.equal(originalForm.outerHTML, originalFormHtml);
  assert.equal(originalForm.hidden, false);

  const link = block.querySelector(`a[href="${REGRESSION_URL}"]`);
  assert.ok(link, 'regression link exists');
  assert.equal(link.textContent, REGRESSION_TITLE);
  assert.match(block.textContent, /Local title matches \(1\)/);
  assert.match(block.textContent, /MPL Studios/);
  assert.match(block.textContent, /Forum: Picture \(Thumbs\) Posts & RAR-files/);
  assert.match(block.textContent, /Author: Allin/);
  assert.match(block.textContent, /Local index: 2 threads within 180 days\./);
  assert.equal(doc.querySelectorAll('form.block').length, 1);

  assert.equal(doc.querySelectorAll('.modal, .overlay, [role="dialog"], .kk-title-search__overlay').length, 0);
  assert.equal(block.hasAttribute('style'), false);
  const style = doc.getElementById('kk-title-search-style');
  assert.ok(style);
  assert.doesNotMatch(style.textContent, /position:\s*(fixed|absolute)/);
  assert.doesNotMatch(dom.window.getComputedStyle(block).position, /fixed|absolute/);
});

test('injects above native board results and keeps them visible and unchanged', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui');
  await seedDatabase(idb, dbName, [regressionThread()]);

  const dom = fixtureDom('search-results.html', 'https://kitty-kats.net/search/41320655/?q=stefani+undercover+angel');
  const doc = dom.window.document;
  const pageContent = doc.querySelector('.p-body-pageContent');
  const nativeResults = doc.getElementById('native-board-results');
  const nativeHtml = nativeResults.outerHTML;
  const nativeText = nativeResults.textContent;

  const result = await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });

  assert.equal(result.status, 'done');
  assert.equal(result.total, 1);
  assert.equal(pageContent.children.length, 2);
  assert.equal(pageContent.children[0].id, 'kk-title-search-results');
  assert.equal(pageContent.children[1], nativeResults);
  assert.equal(doc.getElementById('native-board-results').outerHTML, nativeHtml);
  assert.equal(doc.getElementById('native-board-results').textContent, nativeText);
  assert.equal(nativeResults.hidden, false);
  assert.equal(nativeResults.hasAttribute('style'), false);
  assert.equal(doc.body.contains(nativeResults), true);
  assert.match(nativeResults.textContent, /Older Board Result/);
});

test('injects above native results when a search form is also present', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui');
  await seedDatabase(idb, dbName, [regressionThread()]);

  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/41320655/?q=stefani+undercover+angel');
  const doc = dom.window.document;
  const nativeTemplate = htmlDom(fixture('search-results.html')).window.document.getElementById('native-board-results');
  const importedNative = doc.importNode(nativeTemplate, true);
  const pageContent = doc.querySelector('.p-body-pageContent');
  pageContent.appendChild(importedNative);
  const form = pageContent.querySelector('form.block');

  await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });

  const block = doc.getElementById('kk-title-search-results');
  assert.deepEqual([...pageContent.children], [form, block, importedNative]);
  assert.equal(importedNative.hidden, false);
});

test('renders indexed titles as text, never as markup', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui');
  const hostileTitle = 'Angel <img src=x onerror="window.pwned=1"> <script>window.pwned=2</script>';
  await seedDatabase(idb, dbName, [
    makeThread({
      id: '2946100',
      slug: 'hostile-title',
      title: hostileTitle,
      author: '<b onmouseover="window.pwned=3">BadAuthor</b>',
      prefix: '<i>BadPrefix</i>',
    }),
  ]);

  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/?q=angel');
  const doc = dom.window.document;
  await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });

  const block = doc.getElementById('kk-title-search-results');
  assert.ok(block);
  assert.equal(block.querySelectorAll('img, script, i').length, 0);
  assert.equal(block.querySelectorAll('b').length, 0);
  const link = block.querySelector('a[href$=".2946100/"]');
  assert.equal(link.textContent, hostileTitle);
  assert.match(block.textContent, /<i>BadPrefix<\/i>/);
  assert.match(block.textContent, /<b onmouseover="window.pwned=3">BadAuthor<\/b>/);
  assert.equal(dom.window.pwned, undefined);
});

test('shows clear zero-result and empty-index states without touching native results', async () => {
  const dom = fixtureDom('search-results.html', 'https://kitty-kats.net/search/41320655/?q=does+not+exist');
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const nativeHtml = dom.window.document.getElementById('native-board-results').outerHTML;

  const zero = await api.runSearchPage({
    doc: dom.window.document,
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });
  assert.equal(zero.status, 'done');
  assert.equal(zero.total, 0);
  const zeroBlock = dom.window.document.getElementById('kk-title-search-results');
  assert.match(zeroBlock.textContent, /Local title matches \(0\)/);
  assert.match(zeroBlock.textContent, /No local title matches for "does not exist"\./);
  assert.match(zeroBlock.textContent, /board results below still cover older threads/);
  assert.equal(dom.window.document.getElementById('native-board-results').outerHTML, nativeHtml);

  const emptyIdb = makeIdb();
  const emptyName = uniqueDbName('kk_ui_empty');
  const emptyDom = fixtureDom('search-page.html', SEARCH_URL);
  const empty = await api.runSearchPage({
    doc: emptyDom.window.document,
    locationObj: emptyDom.window.location,
    idb: emptyIdb,
    dbName: emptyName,
    autoSync: false,
    now: () => FIXED_NOW,
  });
  assert.equal(empty.status, 'done');
  assert.equal(empty.total, 0);
  const emptyBlock = emptyDom.window.document.getElementById('kk-title-search-results');
  assert.match(emptyBlock.textContent, /The local index is empty\./);
  assert.match(emptyBlock.textContent, /board results below are unchanged/);
  assert.ok(emptyDom.window.document.querySelector('form.block'));
});

test('native search form submission on /search/ injects local results even when the URL has no q', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_form');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/');
  const doc = dom.window.document;
  const form = doc.querySelector('form.block');
  const input = form.querySelector('input[name="keywords"]');
  const otherForm = doc.createElement('form');
  otherForm.action = '/login/login';
  otherForm.innerHTML = '<input name="keywords" value="stefani undercover angel">';
  doc.body.appendChild(otherForm);

  const unbind = api.bindNativeSearchForm(doc, {
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });

  otherForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(doc.getElementById('kk-title-search-results'), null, 'unrelated forms are ignored');

  input.value = 'stefani undercover angel';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  const block = await until(() => {
    const current = doc.getElementById('kk-title-search-results');
    return current && /Local title matches \(1\)/.test(current.textContent) ? current : null;
  });
  assert.equal(dom.window.location.href, 'https://kitty-kats.net/search/');
  assert.ok(block.querySelector(`a[href="${REGRESSION_URL}"]`));
  assert.deepEqual([...doc.querySelector('.p-body-pageContent').children], [form, block]);
  assert.equal(form.querySelector('input[name="keywords"]').value, 'stefani undercover angel');
  assert.equal(doc.querySelectorAll('.modal, .overlay, [role="dialog"]').length, 0);

  input.value = 'does not exist';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  const emptyBlock = await until(() => {
    const current = doc.getElementById('kk-title-search-results');
    return current && /Local title matches \(0\)/.test(current.textContent) ? current : null;
  });
  assert.match(emptyBlock.textContent, /No local title matches for "does not exist"\./);
  assert.equal(doc.querySelectorAll('#kk-title-search-results').length, 1);

  input.value = 'with and';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => !doc.getElementById('kk-title-search-results'));
  assert.equal(doc.getElementById('kk-title-search-results'), null);
  unbind();
});

test('re-injects local results after XenForo replaces the page content with a no-results response', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_form_replace');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/');
  const doc = dom.window.document;
  const form = doc.querySelector('form.block');
  const input = form.querySelector('input[name="keywords"]');
  input.value = 'stefani undercover angel';

  const unbind = api.bindNativeSearchForm(doc, {
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });

  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => doc.getElementById('kk-title-search-results'));

  const pageContent = doc.querySelector('.p-body-pageContent');
  pageContent.innerHTML = '<div class="blockMessage" id="native-no-results">No results were found.</div>';

  const block = await until(() => {
    const current = doc.getElementById('kk-title-search-results');
    return current && /Local title matches \(1\)/.test(current.textContent) ? current : null;
  });
  assert.ok(block.querySelector(`a[href="${REGRESSION_URL}"]`));
  assert.ok(doc.getElementById('native-no-results'));
  assert.equal(doc.getElementById('native-no-results').textContent, 'No results were found.');
  assert.equal(doc.querySelectorAll('#kk-title-search-results').length, 1);
  unbind();
});

test('stores the submitted query in session storage and reads prefilled queries', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_session');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/');
  const doc = dom.window.document;
  const form = doc.querySelector('form.block');
  const data = new Map();
  const sessionStore = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };

  assert.equal(api.getPrefilledSearchQuery(doc), 'stefani undercover angel');
  assert.equal(api.readLastQuery(sessionStore, FIXED_NOW), '');
  api.saveLastQuery(sessionStore, 'stefani undercover angel', FIXED_NOW);
  assert.equal(api.readLastQuery(sessionStore, FIXED_NOW + 1000), 'stefani undercover angel');
  assert.equal(api.readLastQuery(sessionStore, FIXED_NOW + 6 * api.DAY_MS), '');
  api.clearLastQuery(sessionStore);
  assert.equal(api.readLastQuery(sessionStore, FIXED_NOW), '');

  const unbind = api.bindNativeSearchForm(doc, {
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
    sessionStore,
  });
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  const block = await until(() => {
    const current = doc.getElementById('kk-title-search-results');
    return current && /Local title matches \(1\)/.test(current.textContent) ? current : null;
  });
  assert.ok(block.querySelector(`a[href="${REGRESSION_URL}"]`));
  assert.equal(api.readLastQuery(sessionStore, FIXED_NOW), 'stefani undercover angel');
  unbind();
});

test('sort toggle switches between Newest and Relevance and persists the choice', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_sort');
  await seedDatabase(idb, dbName, [
    makeThread({
      id: '2940050',
      slug: 'clover-old-starter',
      title: 'Clover - Older Starter Match',
      lastActivityAt: FIXED_NOW - 20 * api.DAY_MS,
    }),
    makeThread({
      id: '2940051',
      slug: 'katya-clover-new',
      title: 'Katya Clover - Newer Match',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    }),
  ]);
  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/?q=clover');
  const doc = dom.window.document;
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
  };
  const options = {
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    storage,
    autoSync: false,
    now: () => FIXED_NOW,
  };
  await api.runSearchPage(options);
  const titles = () => [...doc.querySelectorAll('.kk-title-search__item a')].map((link) => link.textContent);
  assert.deepEqual(titles(), ['Katya Clover - Newer Match', 'Clover - Older Starter Match']);
  assert.equal(doc.querySelector('[data-sort-mode="newest"]').getAttribute('aria-pressed'), 'true');
  assert.equal(doc.querySelector('[data-sort-mode="relevance"]').getAttribute('aria-pressed'), 'false');

  doc.querySelector('[data-sort-mode="relevance"]').click();
  assert.deepEqual(titles(), ['Clover - Older Starter Match', 'Katya Clover - Newer Match']);
  assert.equal(doc.querySelector('[data-sort-mode="relevance"]').getAttribute('aria-pressed'), 'true');
  assert.equal(doc.querySelector('[data-sort-mode="newest"]').getAttribute('aria-pressed'), 'false');
  assert.equal(api.readSortMode(storage), 'relevance');

  await api.runSearchPage(options);
  assert.deepEqual(titles(), ['Clover - Older Starter Match', 'Katya Clover - Newer Match']);
  doc.querySelector('[data-sort-mode="newest"]').click();
  assert.deepEqual(titles(), ['Katya Clover - Newer Match', 'Clover - Older Starter Match']);
  assert.equal(api.readSortMode(storage), 'newest');

  const invalidStorage = { getItem: () => 'bogus' };
  assert.equal(api.readSortMode(invalidStorage), 'newest');
  assert.equal(api.readSortMode(null), 'newest');
  api.saveSortMode(storage, 'relevance');
  assert.equal(api.readSortMode(storage), 'relevance');
});

test('forum filter dropdown restricts results, handles zero matches and persists the choice', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_forum_filter');
  await seedDatabase(idb, dbName, [
    makeThread({ id: '2940070', slug: 'clover-f15', title: 'Clover Forum Fifteen', forumId: 15, lastActivityAt: FIXED_NOW - api.DAY_MS }),
    makeThread({ id: '2940071', slug: 'clover-f118', title: 'Clover Forum 118', forumId: 118, lastActivityAt: FIXED_NOW - 2 * api.DAY_MS }),
  ]);
  const dom = fixtureDom('search-page.html', 'https://kitty-kats.net/search/?q=clover');
  const doc = dom.window.document;
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
  };
  const options = {
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    storage,
    autoSync: false,
    now: () => FIXED_NOW,
  };
  await api.runSearchPage(options);
  let select = doc.querySelector('.kk-title-search__forum-filter');
  assert.ok(select);
  assert.equal(select.options.length, 52);
  assert.equal(select.value, 'all');
  let titles = [...doc.querySelectorAll('.kk-title-search__item a')].map((link) => link.textContent);
  assert.deepEqual(titles, ['Clover Forum Fifteen', 'Clover Forum 118']);

  select.value = '118';
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  titles = [...doc.querySelectorAll('.kk-title-search__item a')].map((link) => link.textContent);
  assert.deepEqual(titles, ['Clover Forum 118']);
  assert.equal(api.readForumFilter(storage), '118');

  await api.runSearchPage(options);
  select = doc.querySelector('.kk-title-search__forum-filter');
  assert.equal(select.value, '118');
  titles = [...doc.querySelectorAll('.kk-title-search__item a')].map((link) => link.textContent);
  assert.deepEqual(titles, ['Clover Forum 118']);

  select.value = '43';
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  const empty = doc.querySelector('.kk-title-search__empty');
  assert.ok(empty);
  assert.match(empty.textContent, /in Hardcore Complete Picture Sets/);
  assert.ok(doc.querySelector('.kk-title-search__forum-filter'), 'filter stays available when the selected forum has no matches');

  select = doc.querySelector('.kk-title-search__forum-filter');
  select.value = 'all';
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(api.readForumFilter(storage), 'all');
  titles = [...doc.querySelectorAll('.kk-title-search__item a')].map((link) => link.textContent);
  assert.deepEqual(titles, ['Clover Forum Fifteen', 'Clover Forum 118']);
  assert.equal(api.readForumFilter({ getItem: () => '999999' }), 'all');
  assert.equal(api.normalizeForumFilter('300'), 'all');
});

test('supports the XenForo search fallback URL with a keywords parameter', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_keywords');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const url = 'https://kitty-kats.net/search/search?keywords=stefani+undercover+angel';
  const dom = htmlDom(
    '<!DOCTYPE html><html><head><title>Kitty Kats Forum</title></head><body><div class="p-body-pageContent"><div class="blockMessage" id="native-no-results">No results found.</div></div></body></html>',
    url,
  );
  const doc = dom.window.document;
  const nativeMessage = doc.getElementById('native-no-results');
  const nativeHtml = nativeMessage.outerHTML;
  const page = api.getSearchPageInfo(dom.window.location);
  assert.equal(page.query, 'stefani undercover angel');
  assert.equal(api.getSearchRequest(dom.window.location).query, 'stefani undercover angel');

  const result = await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    autoSync: false,
    now: () => FIXED_NOW,
  });
  assert.equal(result.status, 'done');
  assert.equal(result.query, 'stefani undercover angel');
  assert.equal(result.total, 1);
  const block = doc.getElementById('kk-title-search-results');
  assert.ok(block.querySelector(`a[href="${REGRESSION_URL}"]`));
  assert.equal(nativeMessage.outerHTML, nativeHtml);
  assert.deepEqual([...doc.querySelector('.p-body-pageContent').children], [block, nativeMessage]);
});

test('cleanupLegacyPostSearch removes old post search localStorage keys and IndexedDB', () => {
  const data = new Map([
    [api.LEGACY_POST_STORAGE_KEYS?.[0] || 'kk_title_search.postSearchEnabled', '1'],
    ['kk_title_search.postIndexBase', 'https://old.example/'],
    ['kk_title_search.sortMode', 'relevance'],
  ]);
  const storage = {
    removeItem: (key) => { data.delete(key); },
    getItem: (key) => (data.has(key) ? data.get(key) : null),
  };
  const deleted = [];
  const idb = { deleteDatabase: (name) => { deleted.push(name); return {}; } };
  api.cleanupLegacyPostSearch(storage, idb);
  assert.equal(data.has('kk_title_search.postSearchEnabled'), false);
  assert.equal(data.has('kk_title_search.postIndexBase'), false);
  assert.equal(data.get('kk_title_search.sortMode'), 'relevance');
  assert.deepEqual(deleted, ['kk_post_search']);
});

test('does not inject on pages without a usable search query', async () => {
  const idb = makeIdb();
  const cases = [
    ['https://kitty-kats.net/search/', 'missing q'],
    ['https://kitty-kats.net/search/?q=', 'empty q'],
    ['https://kitty-kats.net/search/?q=with+and+mit', 'only stop words'],
    ['https://kitty-kats.net/forums/picture-thumbs-posts-rar-files.15/', 'forum page'],
    ['http://kitty-kats.net/search/?q=angel', 'insecure origin'],
    ['https://example.org/search/?q=angel', 'foreign origin'],
  ];
  for (const [url, label] of cases) {
    const dom = fixtureDom('search-page.html', url);
    const result = await api.runSearchPage({
      doc: dom.window.document,
      locationObj: dom.window.location,
      idb,
      dbName: uniqueDbName('kk_ui_none'),
      autoSync: false,
      now: () => FIXED_NOW,
    });
    assert.equal(result.status, 'not-search', label);
    assert.equal(dom.window.document.getElementById('kk-title-search-results'), null, label);
    assert.equal(dom.window.document.getElementById('kk-title-search-style'), null, label);
  }
});

test('re-running the search page integration replaces only its own block', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const dom = fixtureDom('search-page.html', SEARCH_URL);
  const doc = dom.window.document;
  const form = doc.querySelector('form.block');

  for (let run = 0; run < 2; run += 1) {
    const result = await api.runSearchPage({
      doc,
      locationObj: dom.window.location,
      idb,
      dbName,
      autoSync: false,
      now: () => FIXED_NOW,
    });
    assert.equal(result.total, 1);
  }

  assert.equal(doc.querySelectorAll('#kk-title-search-results').length, 1);
  assert.equal(doc.querySelectorAll('#kk-title-search-style').length, 1);
  assert.deepEqual([...doc.querySelector('.p-body-pageContent').children], [form, doc.getElementById('kk-title-search-results')]);
});

test('first search imports the shared index immediately and then refreshes New posts', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_sync');
  const dom = fixtureDom('search-page.html', SEARCH_URL);
  const payload = makeSharedIndex([regressionThread()]);
  const gzipBytes = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(payload))));
  const sharedUrl = 'https://index.example.org/kk-title-index.json.gz';
  const requests = [];
  const emptyPosts = '<!DOCTYPE html><html><head><title>New posts | Kitty Kats Forum</title></head><body><div class="p-body-pageContent"></div></body></html>';

  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url === sharedUrl) {
      return binaryResponse(gzipBytes, { url: sharedUrl });
    }
    if (url === 'https://kitty-kats.net/whats-new/posts/') {
      return htmlResponse(emptyPosts, { url: 'https://kitty-kats.net/whats-new/posts/823148/' });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const result = await api.runSearchPage({
    doc: dom.window.document,
    locationObj: dom.window.location,
    idb,
    dbName,
    fetchImpl,
    storage: {
      getItem: (key) => (key === api.SHARED_INDEX_URL_STORAGE_KEY ? sharedUrl : null),
    },
    DOMParserImpl: dom.window.DOMParser,
    pageDelayMs: 0,
    sleep: async () => {},
    now: () => FIXED_NOW,
  });

  assert.equal(result.status, 'done');
  assert.equal(result.total, 1);
  assert.equal(result.threadCount, 1);
  assert.equal(result.sync.shared.status, 'imported');
  assert.equal(result.sync.newPosts.status, 'updated');
  assert.deepEqual(requests.map((request) => request.url), [sharedUrl, 'https://kitty-kats.net/whats-new/posts/']);
  assert.equal(requests[0].options.credentials, 'omit');
  assert.equal(requests[1].options.credentials, 'same-origin');

  const block = dom.window.document.getElementById('kk-title-search-results');
  assert.ok(block.querySelector(`a[href="${REGRESSION_URL}"]`));
  assert.match(block.textContent, /Local index: 1 threads within 180 days\. Shared index updated\. New posts checked\./);
});

test('unavailable shared index and New posts fall back to saved local results with a status note', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_fallback');
  await seedDatabase(idb, dbName, [regressionThread()]);
  const dom = fixtureDom('search-page.html', SEARCH_URL);
  const sharedUrl = 'https://index.example.org/kk-title-index.json.gz';
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(url);
    throw new TypeError('Failed to fetch');
  };

  const result = await api.runSearchPage({
    doc: dom.window.document,
    locationObj: dom.window.location,
    idb,
    dbName,
    fetchImpl,
    sharedIndexUrl: sharedUrl,
    DOMParserImpl: dom.window.DOMParser,
    pageDelayMs: 0,
    sleep: async () => {},
    now: () => FIXED_NOW,
  });

  assert.equal(result.status, 'done');
  assert.equal(result.total, 1);
  assert.equal(result.sync.shared.status, 'error');
  assert.equal(result.sync.newPosts.status, 'error');
  assert.equal(result.sync.forumScan.status, 'error');
  assert.equal(result.sync.forumScan.error, 'network');
  assert.equal(requests.length, 3);
  assert.deepEqual(requests, [
    sharedUrl,
    'https://kitty-kats.net/whats-new/posts/',
    'https://kitty-kats.net/forums/6/',
  ]);

  const block = dom.window.document.getElementById('kk-title-search-results');
  assert.ok(block.querySelector(`a[href="${REGRESSION_URL}"]`));
  assert.match(block.textContent, /Shared index unavailable; showing saved local data\./);
  assert.match(block.textContent, /New posts update failed; showing saved local data\./);
  assert.match(block.textContent, /Public forum scan stopped early; showing saved local data\./);
  assert.ok(block.querySelectorAll(`a[href="${REGRESSION_URL}"]`).length === 1);
  assert.ok(dom.window.document.querySelector('form.block'));
  assert.equal(dom.window.document.getElementById('native-board-results'), null);
});

test('first search scans public forum pages and finds the Stefani thread without a shared index', async () => {
  const idb = makeIdb();
  const dbName = uniqueDbName('kk_ui_forumscan');
  const dom = fixtureDom('search-page.html', SEARCH_URL);
  const doc = dom.window.document;
  const requests = [];
  const emptyPosts = '<!DOCTYPE html><html><head><title>New posts | Kitty Kats Forum</title></head><body><div class="p-body-pageContent"></div></body></html>';
  const fetchImpl = async (url) => {
    requests.push(url);
    if (url === 'https://kitty-kats.net/whats-new/posts/') {
      return htmlResponse(emptyPosts, { url: 'https://kitty-kats.net/whats-new/posts/823148/' });
    }
    const match = /^https:\/\/kitty-kats\.net\/forums\/(\d+)\/$/.exec(url);
    if (match) {
      if (match[1] === '15') {
        return htmlResponse(fixture('forum-thread-list.html'), { url });
      }
      return htmlResponse(EMPTY_FORUM_HTML, { url });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const result = await api.runSearchPage({
    doc,
    locationObj: dom.window.location,
    idb,
    dbName,
    fetchImpl,
    sharedIndexUrl: '',
    DOMParserImpl: dom.window.DOMParser,
    pageDelayMs: 0,
    forumPageDelayMs: 0,
    sleep: async () => {},
    now: () => FIXED_NOW,
  });

  assert.equal(result.status, 'done');
  assert.equal(result.total, 1);
  assert.equal(result.threadCount, 2);
  assert.equal(result.sync.shared.status, 'disabled');
  assert.equal(result.sync.newPosts.status, 'updated');
  assert.equal(result.sync.forumScan.status, 'updated');
  assert.equal(result.sync.forumScan.scanned, 51);
  assert.equal(result.sync.forumScan.total, 51);
  assert.equal(requests.length, 52);
  assert.equal(requests[0], 'https://kitty-kats.net/whats-new/posts/');
  assert.equal(requests[1], 'https://kitty-kats.net/forums/6/');
  assert.equal(requests.includes('https://kitty-kats.net/forums/15/'), true);
  assert.equal(requests.includes('https://kitty-kats.net/forums/300/'), false);

  const block = doc.getElementById('kk-title-search-results');
  const link = block.querySelector(`a[href="${REGRESSION_URL}"]`);
  assert.ok(link, 'regression thread link is rendered after forum scan');
  assert.equal(link.textContent, REGRESSION_TITLE);
  assert.match(block.textContent, /Local title matches \(1\)/);
  assert.match(block.textContent, /Local index: 2 threads within 180 days\./);
  assert.match(block.textContent, /New posts checked\. Public forum pages checked\./);
  assert.doesNotMatch(block.textContent, /Scanning public forum pages/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  api,
  FIXED_NOW,
  REGRESSION_ID,
  makeThread,
  regressionThread,
} from './helpers.js';

const toolPath = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'tools', 'build-index.mjs');

function makeTempDir(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'kk-index-tool-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function runTool(args) {
  return spawnSync(process.execPath, [toolPath, ...args], { encoding: 'utf8' });
}

test('build tool exports only public in-window minimal metadata and optional gzip', (t) => {
  const directory = makeTempDir(t);
  const inputPath = path.join(directory, 'crawl.json');
  const outputPath = path.join(directory, 'out', 'kk-title-index.json');
  const nowIso = new Date(FIXED_NOW).toISOString();

  const duplicateNewer = makeThread({
    id: '2947002',
    slug: 'duplicate-thread',
    title: 'Duplicate Thread Newer',
    lastActivityAt: FIXED_NOW - 2 * 60 * 60 * 1000,
  });
  const rawThreads = [
    regressionThread(),
    makeThread({
      id: '2947001',
      slug: 'minimal-thread',
      title: 'Minimal Thread',
      prefix: '',
      author: '',
      lastActivityAt: FIXED_NOW - api.DAY_MS,
    }),
    makeThread({
      id: '2947002',
      slug: 'duplicate-thread',
      title: 'Duplicate Thread Older',
      lastActivityAt: FIXED_NOW - 5 * api.DAY_MS,
    }),
    duplicateNewer,
    makeThread({
      id: '2947003',
      slug: 'cutoff-thread',
      title: 'Exactly At The Cutoff',
      lastActivityAt: FIXED_NOW - 180 * api.DAY_MS,
    }),
    makeThread({
      id: '2947004',
      slug: 'expired-thread',
      title: 'Expired Thread',
      lastActivityAt: FIXED_NOW - 181 * api.DAY_MS,
    }),
    {
      ...makeThread({ id: '2947005', slug: 'members-thread', title: 'Members Thread' }),
      forumId: 300,
      forumLabel: 'The Twilight Zone',
    },
    {
      ...makeThread({ id: '2947006', slug: 'unknown-forum-thread', title: 'Unknown Forum Thread' }),
      forumId: 999999,
      forumLabel: 'Unknown Forum',
    },
    { id: 'bad', title: 'Broken row' },
    {
      ...makeThread({ id: '2947007', slug: 'extra-fields', title: 'Extra Fields Thread' }),
      body: 'secret-body-content',
      image: 'https://images.example.org/secret.jpg',
      token: 'secret-token-value',
      forumLabel: 'Spoofed Label',
    },
  ];

  writeFileSync(inputPath, JSON.stringify({
    crawledBy: 'test',
    threads: rawThreads,
    token: 'top-level-secret',
  }));

  const stdout = execFileSync(process.execPath, [
    toolPath,
    '--input', inputPath,
    '--output', outputPath,
    '--gzip',
    '--now', nowIso,
  ], { encoding: 'utf8' });

  assert.match(stdout, /Built index: 5 of 10 threads kept/);
  assert.match(stdout, /1 outside 180 days/);
  assert.match(stdout, /3 not public or invalid/);
  assert.equal(existsSync(outputPath), true);
  assert.equal(existsSync(`${outputPath}.gz`), true);

  const jsonText = readFileSync(outputPath, 'utf8');
  const gzipText = gunzipSync(readFileSync(`${outputPath}.gz`)).toString('utf8');
  assert.equal(gzipText, jsonText);

  const envelope = JSON.parse(jsonText);
  assert.deepEqual(Object.keys(envelope), ['format', 'version', 'generatedAt', 'windowDays', 'forums', 'threads']);
  assert.equal(envelope.format, api.INDEX_FORMAT);
  assert.equal(envelope.version, api.INDEX_FORMAT_VERSION);
  assert.equal(envelope.generatedAt, nowIso);
  assert.equal(envelope.windowDays, 180);
  assert.deepEqual(envelope.forums, { 15: 'Picture (Thumbs) Posts & RAR-files' });

  assert.deepEqual(envelope.threads.map((thread) => thread.id), ['2947002', REGRESSION_ID, '2947001', '2947007', '2947003']);
  const regression = envelope.threads.find((thread) => thread.id === REGRESSION_ID);
  assert.deepEqual(regression, {
    id: REGRESSION_ID,
    slug: 'stefani-undercover-angel-2-79-pictures-hi-res-16-dec-2026',
    title: 'Stefani - Undercover Angel 2 - 79 pictures - hi-res (16 Dec, 2026)',
    prefix: 'MPL Studios',
    author: 'Allin',
    startedAt: Date.parse('2026-12-16T08:23:29+0000'),
    lastActivityAt: Date.parse('2026-12-16T08:23:29+0000'),
    forumId: 15,
  });

  const minimal = envelope.threads.find((thread) => thread.id === '2947001');
  assert.equal('prefix' in minimal, false);
  assert.equal('author' in minimal, false);
  assert.equal('forumLabel' in minimal, false);

  for (const forbidden of ['secret-body-content', 'images.example.org', 'secret-token-value', 'Spoofed Label', 'top-level-secret', 'crawledBy']) {
    assert.equal(jsonText.includes(forbidden), false, `output must not contain ${forbidden}`);
  }
  for (const thread of envelope.threads) {
    assert.deepEqual(
      Object.keys(thread).every((key) => ['id', 'slug', 'title', 'prefix', 'author', 'startedAt', 'lastActivityAt', 'forumId'].includes(key)),
      true,
    );
    assert.equal(thread.id === '2947005' || thread.id === '2947006' || thread.id === '2947004', false);
  }
});

test('build tool accepts a raw array, writes plain JSON without gzip, and is deterministic', (t) => {
  const directory = makeTempDir(t);
  const inputPath = path.join(directory, 'array.json');
  const firstOutput = path.join(directory, 'first.json');
  const secondOutput = path.join(directory, 'second.json');
  const nowIso = new Date(FIXED_NOW).toISOString();
  writeFileSync(inputPath, JSON.stringify([
    regressionThread(),
    makeThread({ id: '2947100', slug: 'second-thread', title: 'Second Thread', lastActivityAt: FIXED_NOW - 1000 }),
  ]));

  const first = runTool(['--input', inputPath, '--output', firstOutput, '--now', nowIso]);
  const second = runTool(['--input', inputPath, '--output', secondOutput, '--now', nowIso]);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(readFileSync(firstOutput, 'utf8'), readFileSync(secondOutput, 'utf8'));
  assert.equal(existsSync(`${firstOutput}.gz`), false);
  assert.equal(JSON.parse(readFileSync(firstOutput, 'utf8')).threads.length, 2);
});

test('build tool validates its arguments and input files', (t) => {
  const directory = makeTempDir(t);

  const missingInput = runTool([]);
  assert.notEqual(missingInput.status, 0);
  assert.match(missingInput.stderr, /Missing required --input/);
  assert.match(missingInput.stderr, /Usage:/);

  const unknownArg = runTool(['--input', 'x.json', '--wat']);
  assert.notEqual(unknownArg.status, 0);
  assert.match(unknownArg.stderr, /Unknown argument/);

  const gzipOutput = runTool(['--input', 'x.json', '--output', 'index.json.gz']);
  assert.notEqual(gzipOutput.status, 0);
  assert.match(gzipOutput.stderr, /--output must be a \.json path/);

  const badNow = runTool(['--input', 'x.json', '--now', 'not-a-date']);
  assert.notEqual(badNow.status, 0);
  assert.match(badNow.stderr, /Invalid --now date/);

  const missingFile = runTool(['--input', path.join(directory, 'does-not-exist.json')]);
  assert.notEqual(missingFile.status, 0);
  assert.match(missingFile.stderr, /Error:/);

  const invalidJsonPath = path.join(directory, 'invalid.json');
  writeFileSync(invalidJsonPath, '{broken');
  const invalidJson = runTool(['--input', invalidJsonPath]);
  assert.notEqual(invalidJson.status, 0);
  assert.match(invalidJson.stderr, /not valid JSON/);

  const noThreadsPath = path.join(directory, 'no-threads.json');
  writeFileSync(noThreadsPath, JSON.stringify({ threads: 'nope' }));
  const noThreads = runTool(['--input', noThreadsPath]);
  assert.notEqual(noThreads.status, 0);
  assert.match(noThreads.stderr, /must contain a threads array/);

  const help = runTool(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
});

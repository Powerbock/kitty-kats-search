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

const USAGE = `Usage:
  node tools/build-index.mjs --input <crawl.json> [options]

Options:
  --input <file>    Crawl export containing a "threads" array (or a raw array)
  --output <file>   Output JSON path (default: exports/kk-title-index.json)
  --gzip            Also write <output>.gz with maximum gzip compression
  --now <date>      Override the build time for reproducible output (ISO date)
  --help            Show this help

The output contains only public metadata for allowlisted public forums and
threads active within the last 180 days. The tool performs no network access.
`;

class CliError extends Error {}

export function parseArgs(argv) {
  const options = {
    input: null,
    output: path.join('exports', 'kk-title-index.json'),
    gzip: false,
    now: new Date(),
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--gzip') {
      options.gzip = true;
    } else if (arg === '--input' || arg === '--output' || arg === '--now') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new CliError(`Missing value for ${arg}`);
      }
      index += 1;
      if (arg === '--input') {
        options.input = value;
      } else if (arg === '--output') {
        options.output = value;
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
  if (!options.help && !options.input) {
    throw new CliError('Missing required --input <file>');
  }
  if (options.output.toLowerCase().endsWith('.gz')) {
    throw new CliError('--output must be a .json path; add --gzip to write a .gz file alongside it');
  }
  return options;
}

function minimalThread(record) {
  const output = {
    id: record.id,
    slug: record.slug,
    title: record.title,
  };
  if (record.prefix) {
    output.prefix = record.prefix;
  }
  if (record.author) {
    output.author = record.author;
  }
  output.startedAt = record.startedAt;
  output.lastActivityAt = record.lastActivityAt;
  output.forumId = record.forumId;
  return output;
}

export function buildIndex(rawThreads, { now = new Date(), allowedForums = api.PUBLIC_FORUMS } = {}) {
  if (!Array.isArray(rawThreads)) {
    throw new CliError('Input must contain a threads array');
  }
  const nowMs = now.getTime();
  const cutoff = api.windowCutoff(nowMs);
  const accepted = new Map();
  const stats = {
    total: rawThreads.length,
    kept: 0,
    outsideWindow: 0,
    notPublicOrInvalid: 0,
    supersededDuplicates: 0,
  };

  for (const raw of rawThreads) {
    const record = api.normalizeThreadRecord(raw, { allowedForums });
    if (!record) {
      stats.notPublicOrInvalid += 1;
      continue;
    }
    if (record.lastActivityAt < cutoff) {
      stats.outsideWindow += 1;
      continue;
    }
    const previous = accepted.get(record.id);
    if (!previous) {
      accepted.set(record.id, record);
      continue;
    }
    if (record.lastActivityAt >= previous.lastActivityAt) {
      accepted.set(record.id, record);
    }
    stats.supersededDuplicates += 1;
  }

  const records = [...accepted.values()].sort((left, right) => (
    right.lastActivityAt - left.lastActivityAt
    || left.id.localeCompare(right.id, 'en', { numeric: true })
  ));
  stats.kept = records.length;

  const forums = {};
  const forumIds = [...new Set(records.map((record) => record.forumId))].sort((left, right) => left - right);
  for (const forumId of forumIds) {
    forums[String(forumId)] = allowedForums[String(forumId)];
  }

  const envelope = {
    format: api.INDEX_FORMAT,
    version: api.INDEX_FORMAT_VERSION,
    generatedAt: now.toISOString(),
    windowDays: api.WINDOW_DAYS,
    forums,
    threads: records.map(minimalThread),
  };
  return { envelope, stats };
}

export async function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr.write(`Error: ${error.message}\n\n${USAGE}`);
    return 1;
  }
  if (options.help) {
    stdout.write(USAGE);
    return 0;
  }

  try {
    const rawText = (await readFile(options.input, 'utf8')).replace(/^\uFEFF/, '');
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new CliError('Input file is not valid JSON');
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (!Array.isArray(parsed.threads)) {
        throw new CliError('Input JSON object must contain a threads array');
      }
      parsed = parsed.threads;
    }
    if (!Array.isArray(parsed)) {
      throw new CliError('Input JSON must be an array or an object with a threads array');
    }

    const { envelope, stats } = buildIndex(parsed, { now: options.now });
    const json = `${JSON.stringify(envelope)}\n`;
    const outputPath = path.resolve(options.output);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, json, 'utf8');

    const written = [outputPath];
    if (options.gzip) {
      const gzipPath = `${outputPath}.gz`;
      await writeFile(gzipPath, gzipSync(Buffer.from(json, 'utf8'), { level: 9 }));
      written.push(gzipPath);
    }

    stdout.write(
      `Built index: ${stats.kept} of ${stats.total} threads kept `
      + `(${stats.outsideWindow} outside 180 days, ${stats.notPublicOrInvalid} not public or invalid, `
      + `${stats.supersededDuplicates} duplicate records superseded).\n`
      + `Wrote: ${written.join(', ')}\n`,
    );
    return 0;
  } catch (error) {
    stderr.write(`Error: ${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}

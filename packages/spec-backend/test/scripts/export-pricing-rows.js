#!/usr/bin/env node

/**
 * Projects the permanent message corpus down to what legacy update pricing
 * reads, so a consumer can replay real chain history without carrying the
 * corpus.
 *
 * A refund for an update is computed from three numbers and nothing else: the
 * height the spec being replaced was confirmed at, that spec's `expire`, and
 * the height the update is priced at. Everything else in a message — the
 * compose, the owner, the ports — is irrelevant to it, so a row here is three
 * integers and a version.
 *
 * The projection exists because the awkward cases cannot be invented. An app
 * registered before the PON fork and updated after it is where block-space
 * arithmetic and time-space arithmetic diverge; a synthetic fixture has no
 * reason to contain one, and real history does.
 *
 * Output is gitignored and regenerated, like the corpus it comes from. A
 * consumer's test should skip when the file is absent rather than fail — the
 * data is derived, and a suite that cannot run without it is a suite that
 * blocks a clone.
 *
 * Usage:
 *   node test/scripts/export-pricing-rows.js [out-file]
 *   npm run export-pricing-rows
 *
 * Needs all-messages.json — `npm run fetch-fixtures` — and a raised heap:
 *   node --max-old-space-size=4096 test/scripts/export-pricing-rows.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { specTransitions } from '../../src/testing/specTransitions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures');
const SOURCE = path.join(FIXTURES_DIR, 'all-messages.json');
const OUT = process.argv[2] || path.join(FIXTURES_DIR, 'pricing-update-rows.json');

if (!fs.existsSync(SOURCE)) {
  console.error(`missing ${SOURCE} — run: npm run fetch-fixtures`);
  process.exit(1);
}

const messages = JSON.parse(fs.readFileSync(SOURCE, 'utf8'));

// The walk itself is `specTransitions`, published from /testing so a consumer
// computes it rather than being handed a file — the pairing is the part that is
// easy to get wrong, and one copy of it is the point.
const rows = specTransitions(messages).map((t) => ({
  prevHeight: t.from.height,
  prevExpire: t.from.expire,
  updateHeight: t.to.height,
  version: t.to.version,
}));

fs.writeFileSync(OUT, JSON.stringify(rows));

const legacy = rows.filter((r) => r.version < 9).length;
const bytes = fs.statSync(OUT).size;
console.log(`wrote ${rows.length} update rows (${legacy} legacy) to ${OUT}`);
console.log(`${(bytes / 1024 / 1024).toFixed(2)} MB, from ${messages.length} messages`);

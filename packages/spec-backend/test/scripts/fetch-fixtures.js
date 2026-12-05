#!/usr/bin/env node

/**
 * Fetches production fixtures from a FluxOS node for integration testing.
 *
 * Downloads:
 *   - all-messages.json  (~62MB, all permanent app messages)
 *   - all-specs.json     (~600KB, all global app specifications)
 *
 * Usage:
 *   node test/scripts/fetch-fixtures.js [node-url]
 *   npm run fetch-fixtures
 *
 * Default node: https://api.runonflux.io
 */

import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures');
const NODE_URL = process.argv[2] || 'https://api.runonflux.io';

/**
 * @typedef {{owner?: unknown, appSpecifications?: {owner?: unknown}}} FixtureEntry
 * @type {Array<{endpoint: string, file: string, description: string, filter: (entry: FixtureEntry) => boolean}>}
 */
const FIXTURES = [
  {
    endpoint: '/apps/permanentmessages',
    file: 'all-messages.json',
    description: 'permanent app messages',
    filter: (entry) => {
      // Filter known-broken on-chain entries — keeping them obscures real
      // signal in fromLegacy / signature replay scans.
      const owner = entry.appSpecifications && entry.appSpecifications.owner;
      return !KNOWN_BROKEN_OWNERS.has(owner);
    },
  },
  {
    endpoint: '/apps/globalappsspecifications',
    file: 'all-specs.json',
    description: 'global app specifications',
    filter: (entry) => !KNOWN_BROKEN_OWNERS.has(entry.owner),
  },
];

// Known-broken owners on the production chain that fail signature
// verification by design (not Bitcoin P2PKH or Ethereum addresses).
// These exist on chain but cannot meaningfully validate. Filter them
// from fixtures so they don't pollute test scans.
/** @type {Set<unknown>} */
const KNOWN_BROKEN_OWNERS = new Set([
  'eatme.kas', // one v8 app whose owner is a Kaspa address string
]);

/**
 * @param {string} url
 * @returns {Promise<{data?: unknown}>}
 */
function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { timeout: 120000 }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} from ${url}`));
        return;
      }
      /** @type {Buffer[]} */
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString();
          const parsed = JSON.parse(raw);
          resolve(parsed);
        } catch (e) {
          reject(new Error(`Failed to parse response from ${url}: ${e instanceof Error ? e.message : e}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout fetching ${url}`)); });
  });
}

async function main() {
  console.log(`Fetching fixtures from ${NODE_URL}`);
  console.log(`Output: ${FIXTURES_DIR}`);
  console.log('');

  fs.mkdirSync(FIXTURES_DIR, { recursive: true });

  for (const { endpoint, file, description, filter } of FIXTURES) {
    const url = `${NODE_URL}${endpoint}`;
    const outPath = path.join(FIXTURES_DIR, file);

    process.stdout.write(`  ${description}... `);

    try {
      const response = await fetchJSON(url);
      const raw = response.data;

      if (!raw || !Array.isArray(raw)) {
        throw new Error(`Unexpected response shape — expected { data: [...] }`);
      }

      const data = filter ? raw.filter(filter) : raw;
      const filtered = raw.length - data.length;

      fs.writeFileSync(outPath, JSON.stringify(data));
      const sizeMB = (fs.statSync(outPath).size / 1024 / 1024).toFixed(1);
      const filterNote = filtered > 0 ? ` (filtered ${filtered} known-broken)` : '';
      console.log(`${data.length} items, ${sizeMB}MB → ${file}${filterNote}`);
    } catch (e) {
      console.log(`FAILED: ${e instanceof Error ? e.message : e}`);
      process.exitCode = 1;
    }
  }

  console.log('');
  console.log('Done. Run integration tests with: npm run test:full');
}

main();

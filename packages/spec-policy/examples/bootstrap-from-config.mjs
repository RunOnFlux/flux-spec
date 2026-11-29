#!/usr/bin/env node

/**
 * Library usage example — load the bootstrap config file, encode all
 * messages, and print the full results object.
 *
 * Usage:  node examples/bootstrap-from-config.mjs
 *         node examples/bootstrap-from-config.mjs path/to/custom.json
 */

import { readFileSync } from 'fs';
import { inspect } from 'util';
import { buildFromConfig, validateBootstrapConfig } from '../src/index.js';

const configPath = process.argv[2] || new URL('../config/bootstrap.json', import.meta.url).pathname;
const config = JSON.parse(readFileSync(configPath, 'utf8'));

const verdict = validateBootstrapConfig(config);
if (!verdict.valid) {
  console.error(`${configPath} fails bootstrap-schema.json:`);
  for (const error of verdict.errors) console.error(`  ${error}`);
  process.exit(1);
}

const results = buildFromConfig(config);

console.log(inspect(results, { depth: null, colors: true, maxArrayLength: null }));

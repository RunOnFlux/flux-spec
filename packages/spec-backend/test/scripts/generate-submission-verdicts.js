#!/usr/bin/env node

/**
 * Writes test/fixtures/legacy-submission-verdicts.json: the v1-v8 submission
 * door's refusal of each cleartext message on chain it refuses, from the
 * corpus fixture (all-messages.json, `npm run fetch-fixtures`).
 *
 * A message is judged at its own height. The submission rules are stricter
 * than those some messages were accepted under, so some are refused; every
 * other message in the corpus is accepted. `throughHeight` is the corpus's
 * highest height; parseAtTheDoor.test.js holds a message above it to the rules
 * recorded here.
 *
 * Usage:
 *   node test/scripts/generate-submission-verdicts.js
 *
 * Review the diff before committing it: a changed verdict is a changed rule.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chain, ValidationError } from '@runonflux/flux-spec';
import { versionClassFor } from '../../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, '..', 'fixtures');

/** @type {Array<{hash: string, height: number, appSpecifications?: Record<string, unknown>, zelAppSpecifications?: Record<string, unknown>}>} */
const messages = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'all-messages.json'), 'utf8'));

/** @type {Record<string, [string, Array<string|number>]>} */
const refused = {};
let throughHeight = 0;
for (const message of messages) {
  throughHeight = Math.max(throughHeight, message.height);
  const spec = message.appSpecifications || message.zelAppSpecifications;
  const version = spec?.['version'];
  if (!spec || typeof version !== 'number' || version < 1 || version > 8) continue;
  if (version === 8 && typeof spec['enterprise'] === 'string' && spec['enterprise'] !== '') continue;
  const VersionClass = versionClassFor(version);
  if (!VersionClass) throw new Error(`no class for version ${version}`);
  try {
    VersionClass.fromSubmission(structuredClone(spec), { chain: Chain.MAIN, height: message.height });
  } catch (err) {
    if (!ValidationError.isValidationError(err)) throw err;
    const first = err.errors[0];
    if (!first) throw err;
    refused[message.hash] = [first.code, first.path];
  }
}

const lines = Object.entries(refused).sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([hash, verdict]) => `  ${JSON.stringify(hash)}: ${JSON.stringify(verdict)}`);
fs.writeFileSync(
  path.join(FIXTURES, 'legacy-submission-verdicts.json'),
  `{\n "throughHeight": ${throughHeight},\n "refused": {\n${lines.join(',\n')}\n }\n}\n`,
);
console.log(`${lines.length} refused, through height ${throughHeight}`);

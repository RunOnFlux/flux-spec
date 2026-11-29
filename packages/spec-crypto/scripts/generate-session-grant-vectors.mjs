#!/usr/bin/env node
/**
 * Write @runonflux/flux-spec's vectors/sessionGrants.json from the generator.
 *
 * Usage: npm run generate:session-grant-vectors (in packages/spec-crypto)
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildSessionGrantVectors } from '../src/testing/sessionGrantVectors.js';

const out = fileURLToPath(new URL('../../spec/vectors/sessionGrants.json', import.meta.url));
await writeFile(out, `${JSON.stringify(await buildSessionGrantVectors(), null, 2)}\n`);
console.log(`wrote ${out}`);

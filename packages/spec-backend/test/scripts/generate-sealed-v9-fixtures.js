#!/usr/bin/env node

/**
 * Generate the sealed-v9 fixtures.
 *
 * There is no sealed v9 spec on chain and none in the corpus fixtures: in v9
 * the owner never produces the sealed form. A registration arrives HPKE-sealed
 * to the node, which opens it, validates the cleartext, and only then seals it
 * for storage and broadcast. So the sealed form is a node-side artefact, and
 * the only way to have one to test against is to make one.
 *
 * Every seal here uses real AES-256-GCM through InsecureTestCryptoProvider, with a
 * fixed test key and nonce, so the output is byte-identical on every run and
 * `sealedV9Fixtures.test.js` can regenerate it and compare. Nothing derives a
 * key from anything; see InsecureTestCryptoProvider for why.
 *
 * Usage:
 *   node test/scripts/generate-sealed-v9-fixtures.js
 *   npm run generate-sealed-fixtures
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OpenedSpec, buildSignaturePayloadV2, FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
// Registers the sealed forms OpenedSpec.seal draws on.
import { InsecureTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import { sourceSpecs } from './sealedV9Sources.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', 'fixtures', 'sealed-v9-specs.json');
const OUT_EVENTS = path.join(__dirname, '..', 'fixtures', 'sealed-v9-events.json');

/**
 * Fixed so the event fixture is reproducible like the specs. The signature is a
 * placeholder, not a real one: signing as these owners would need their private
 * keys. The message hash is computed OVER the placeholder, so hash verification
 * passes and signature verification fails — the same trade AppEventV2.test.js
 * makes, and enough for the commands that never check a signature.
 *
 * It has to be SHAPED like a signature even so. The v2 message hash covers the
 * signature's BYTES rather than its text, so a placeholder that does not decode
 * to 65 bytes cannot identify a message at all — `computeMessageHashV2` refuses
 * it rather than hashing something meaningless. This is 65 bytes: header 31,
 * R = 32 x 0xfb, S = 32 x 0x7b.
 */
const EVENT_TIMESTAMP = 1751628709048;
const PLACEHOLDER_SIGNATURE = Buffer.concat([
  Buffer.from([31]), Buffer.alloc(32, 0xfb), Buffer.alloc(32, 0x7b),
]).toString('base64');

/**
 * Seal one cleartext submission blob.
 *
 * Through `fromSubmission` rather than `deserialize`, so a source blob that
 * would never have been accepted in the first place cannot become a fixture
 * other tests then treat as representative.
 *
 * As a private spec, through OpenedSpec: the encryption-forcing rules refuse a
 * spec carrying imageAuth or telemetry unless it is one, and it seals itself.
 */
/** @param {import('@runonflux/flux-spec').SpecBlob} blob */
export async function sealOne(blob) {
  const sealed = await FluxAppSpecV9.fromPrivateSubmission(blob, { chain: Chain.MAIN }).seal(new InsecureTestCryptoProvider());
  return sealed.serialize();
}

/**
 * Wrap a sealed spec in the confirmed v9 event envelope a node would store.
 *
 * `contentHash` is the owner's hash of the CLEARTEXT canonical form — it is
 * carried in the envelope precisely because a reader holding only the sealed
 * spec cannot recompute it. That asymmetry is the whole point of the fixture:
 * `event hash` can still report the stored hash and must stop claiming it can
 * derive one.
 */
/**
 * @param {import('@runonflux/flux-spec').SpecBlob} sealedDoc
 * @param {import('@runonflux/flux-spec').SpecBlob} sourceBlob
 */
export function wrapInEvent(sealedDoc, sourceBlob) {
  // Same blob, same envelope: this is the cleartext hash of a spec that is
  // sealed in the document this event wraps.
  const contentHash = FluxAppSpecV9.fromPrivateSubmission(sourceBlob, { chain: Chain.MAIN }).contentHash();
  const type = 'fluxappregister';
  // Built through the library, not restated here: these fixtures exist to be
  // read back by the event classes and the CLI, so a second copy of the payload
  // format would only ever differ from the one they verify against. The format
  // itself is pinned independently, by the literal digest in
  // spec-backend's signaturePayload suite.
  const payload = buildSignaturePayloadV2(type, 2, contentHash, EVENT_TIMESTAMP, true);
  const hash = crypto.createHash('sha256')
    .update(Buffer.from(payload, 'utf8'))
    .update(Buffer.from(PLACEHOLDER_SIGNATURE, 'base64'))
    .digest('hex');
  return {
    type,
    version: 2,
    appSpecifications: sealedDoc,
    contentHash,
    hash,
    timestamp: EVENT_TIMESTAMP,
    extend: true,
    signature: PLACEHOLDER_SIGNATURE,
    txid: '9f2c4b1ae7d3086f5c2a1b4e8d7096a3f5b2c8e1d4a7096b3f2c5e8a1d4b7096',
    height: 2500000,
    valueSat: 1000000000,
    registeredAt: 1751628800,
  };
}

/** The fixture file's contents, as an object. Exported so the test can rebuild it. */
export async function buildFixtures() {
  /** @type {Record<string, import('@runonflux/flux-spec').SpecBlob>} */
  const out = {};
  for (const [name, blob] of Object.entries(sourceSpecs)) {
    out[name] = await sealOne(blob);
  }
  return out;
}

/** The event fixture's contents. One envelope per sealed spec. */
/** @param {Record<string, import('@runonflux/flux-spec').SpecBlob>} [specs] */
export async function buildEventFixtures(specs) {
  const sealed = specs ?? await buildFixtures();
  /** @type {Record<string, ReturnType<typeof wrapInEvent>>} */
  const out = {};
  for (const [name, blob] of Object.entries(sourceSpecs)) {
    const sealedDoc = sealed[name];
    if (sealedDoc === undefined) throw new Error(`no sealed spec for ${name}`);
    out[name] = wrapInEvent(sealedDoc, blob);
  }
  return out;
}

async function main() {
  const fixtures = await buildFixtures();
  fs.writeFileSync(OUT, `${JSON.stringify(fixtures, null, 2)}\n`);
  const events = await buildEventFixtures(fixtures);
  fs.writeFileSync(OUT_EVENTS, `${JSON.stringify(events, null, 2)}\n`);
  const names = Object.keys(fixtures);
  console.log(`wrote ${names.length} sealed v9 specs to ${path.relative(process.cwd(), OUT)}`);
  console.log(`wrote ${names.length} sealed v9 events to ${path.relative(process.cwd(), OUT_EVENTS)}`);
  for (const name of names) {
    console.log(`  ${name}: ${JSON.stringify(fixtures[name]).length} bytes`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}

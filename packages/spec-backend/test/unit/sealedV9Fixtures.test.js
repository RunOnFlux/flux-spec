import { assert, expect } from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FluxAppSpecV9, ValidationError, Chain, ValidationPurpose,
} from '@runonflux/flux-spec';
import { SealedSpecV9 } from '@runonflux/flux-spec';
import { METADATA_KEYS, PAYLOAD_KEYS } from '@runonflux/flux-spec/internal';
import { deserializeSpec, deserializeLegacySpec } from '../../src/domain/deserializeSpec.js';
import { InsecureTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import { buildFixtures, buildEventFixtures } from '../scripts/generate-sealed-v9-fixtures.js';
import { sourceSpecs } from '../scripts/sealedV9Sources.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.join(__dirname, '..', 'fixtures', 'sealed-v9-specs.json');
const EVENT_PATH = path.join(__dirname, '..', 'fixtures', 'sealed-v9-events.json');
const fixtures = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
const events = JSON.parse(fs.readFileSync(EVENT_PATH, 'utf8'));
const productionSpecs = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'spec', 'test', 'fixtures', 'production-specs.json'),
  'utf8',
));
/**
 * @param {string} key
 * @returns {key is keyof typeof sourceSpecs}
 */
const isSourceName = (key) => Object.hasOwn(sourceSpecs, key);
const names = Object.keys(sourceSpecs).filter(isSourceName);

const provider = () => new InsecureTestCryptoProvider();

// Every source in this file is a spec that gets sealed, carrying imageAuth and
// telemetry, which only a private spec may submit. Here each is read as a
// document that already exists, for its wire form and content hash; the
// generator validates them as private submissions.
/** @param {import('@runonflux/flux-spec').SpecBlob} blob */
const fromSealedSource = (blob) => FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });

/**
 * The error a promise rejected with, or undefined if it resolved.
 * @param {Promise<unknown>} promise
 * @returns {Promise<unknown>}
 */
async function rejection(promise) {
  try {
    await promise;
    return undefined;
  } catch (err) {
    return err;
  }
}

/**
 * Assert a decrypt failed at the AEAD, and not at some later check.
 *
 * Every tamper below is ALSO caught downstream — by the derived-projection
 * rules, the ttl bound, or the resource cross-check — and all of those throw
 * ValidationError, so each case asserts the AEAD failure itself: an assertion
 * accepting any error would pass with the binding removed.
 * @param {unknown} err
 * @param {string} what
 */
function expectSealBroken(err, what) {
  assert.instanceOf(err, Error, `${what}: nothing rejected it`);
  expect(err, `${what}: rejected downstream, not by the AAD`)
    .to.not.be.instanceOf(ValidationError);
  expect(err.message, `${what}: not an AEAD failure`).to.match(/ghash|gcm|tag/i);
}

/**
 * A committed sealed v9 document, read as the sealed spec it is.
 * @param {import('@runonflux/flux-spec').SpecBlob} doc
 */
function readSealed(doc) {
  const spec = deserializeSpec(doc, { chain: Chain.MAIN });
  assert.instanceOf(spec, SealedSpecV9);
  return spec;
}

describe('sealed v9 fixtures', () => {
  // The provider is the instrument every other test here reads through, so it
  // is measured before it is trusted. Checking only the committed fixture
  // would not do it: swapping the provider for a base64 mock leaves the
  // committed bytes real, and only the regeneration check notices.
  describe('InsecureTestCryptoProvider', () => {
    const plaintext = Buffer.from('{"components":{"app":{}}}', 'utf8');
    const aad = Buffer.from('bound-metadata', 'utf8');

    it('actually encrypts', async () => {
      const sealed = await provider().encrypt(plaintext, aad);
      expect(sealed.algorithm).to.equal('AES-256-GCM');
      expect(sealed.ciphertext).to.not.equal(plaintext.toString('base64'));
      expect(Buffer.from(sealed.nonce, 'base64')).to.have.length(12);
      expect(Buffer.from(sealed.tag, 'base64')).to.have.length(16);
    });

    it('round-trips under the same AAD', async () => {
      const sealed = await provider().encrypt(plaintext, aad);
      const back = await provider().decrypt(sealed, aad);
      expect(Buffer.from(back).equals(plaintext)).to.equal(true);
    });

    it('rejects a different AAD', async () => {
      const sealed = await provider().encrypt(plaintext, aad);
      const err = await rejection(provider().decrypt(sealed, Buffer.from('other', 'utf8')));
      expectSealBroken(err, 'provider AAD');
    });

    // The fixture is committed, so a provider that varied per run would turn
    // every regeneration into a spurious diff.
    it('is byte-reproducible', async () => {
      const first = await provider().encrypt(plaintext, aad);
      const second = await provider().encrypt(plaintext, aad);
      expect(first).to.deep.equal(second);
    });
  });

  it('covers every source spec', () => {
    expect(names.length).to.be.greaterThan(0);
    expect(Object.keys(fixtures)).to.deep.equal(names);
  });

  // Adding a v9 field means adding it to one of the two key sets, and this is
  // what makes the omission visible: without it a new field is simply absent
  // from every fixture, every round-trip still passes, and the seal is never
  // exercised over it. `maximal` carries all of them.
  it('exercises every declared top-level field', () => {
    const declared = [...METADATA_KEYS, ...PAYLOAD_KEYS];
    const maximal = fromSealedSource(sourceSpecs.maximal).serialize();
    const missing = declared.filter((key) => !Object.hasOwn(maximal, key));
    expect(missing, 'maximal does not carry these — the seal is untested over them')
      .to.deep.equal([]);
  });

  // The fixture is a committed build product. Without this, a change to the
  // sealed key sets, to canonicalisation, or to the synthetic corpus it derives
  // from leaves a stale file that every other test here still trusts.
  // Rebuilding runs the full submission validator over every source spec —
  // seconds, not milliseconds, and past mocha's default.
  it('is byte-identical to a fresh generation', async function regenerate() {
    this.timeout(30000);
    const regenerated = await buildFixtures();
    expect(JSON.stringify(regenerated, null, 2)).to.equal(
      JSON.stringify(fixtures, null, 2),
      'sealed-v9-specs.json is stale — run: npm run generate-sealed-fixtures',
    );
    const regeneratedEvents = await buildEventFixtures(regenerated);
    expect(JSON.stringify(regeneratedEvents, null, 2)).to.equal(
      JSON.stringify(events, null, 2),
      'sealed-v9-events.json is stale — run: npm run generate-sealed-fixtures',
    );
  });

  // The envelope carries the owner's hash of the CLEARTEXT canonical form. A
  // holder of the sealed spec alone cannot recompute it, which is exactly why
  // it travels in the envelope rather than being derived on arrival.
  it('wraps each sealed spec in an event carrying the cleartext content hash', () => {
    expect(Object.keys(events)).to.deep.equal(names);
    for (const name of names) {
      const event = events[name];
      expect(event.appSpecifications, name).to.deep.equal(fixtures[name]);
      expect(event.contentHash, name)
        .to.equal(fromSealedSource(sourceSpecs[name]).contentHash());
      expect(event.version, name).to.equal(2);
    }
  });

  it('was sealed with real AES-256-GCM, not a mock', () => {
    for (const name of names) {
      const { encrypted } = fixtures[name];
      expect(encrypted.algorithm, name).to.equal('AES-256-GCM');
      // GCM's own sizes, base64-encoded. A mock's 'mock-nonce' fails both.
      expect(Buffer.from(encrypted.nonce, 'base64').length, name).to.equal(12);
      expect(Buffer.from(encrypted.tag, 'base64').length, name).to.equal(16);
      // A base64-of-plaintext mock would decode straight back to readable JSON.
      const raw = Buffer.from(encrypted.ciphertext, 'base64').toString('utf8');
      expect(raw, name).to.not.include('"components"');
    }
  });

  for (const name of names) {
    describe(name, () => {
      const doc = () => structuredClone(fixtures[name]);

      it('deserializes to a sealed SealedSpecV9', () => {
        const spec = deserializeSpec(doc(), { chain: Chain.MAIN });
        expect(spec).to.be.instanceOf(SealedSpecV9);
        expect(spec.sealed).to.equal(true);
        expect(spec.isEncrypted).to.equal(true);
      });

      // The guard the class docstring asks for: a top-level v9 field in neither
      // METADATA_KEYS nor PAYLOAD_KEYS is dropped at encryption and comes back
      // null, which moves the content hash and fails the app's verification on
      // every node. Comparing canonical forms is what notices.
      it('round-trips to the source spec, field for field', async () => {
        const decrypted = await readSealed(doc()).decrypt(provider());
        const source = fromSealedSource(sourceSpecs[name]);
        expect(decrypted.toCanonical()).to.deep.equal(source.toCanonical());
        expect(decrypted.contentHash()).to.equal(source.contentHash());
      });

      it('leaves no top-level field outside the two key sets', () => {
        const source = fromSealedSource(sourceSpecs[name]).serialize();
        /** @type {Set<string>} */
        const covered = new Set([...METADATA_KEYS, ...PAYLOAD_KEYS]);
        const uncovered = Object.keys(source).filter((key) => !covered.has(key));
        expect(uncovered, `${name}: neither sealed nor readable`).to.deep.equal([]);
      });

      // The two summaries are cleartext by design: they say how big the app is
      // and which features it uses, never what a sealed field holds. A flag may
      // share a sealed field's name (`telemetry`), which is why they are set
      // aside here rather than scanned.
      it('exposes no sealed field in the clear', () => {
        const {
          encrypted, resources, features, ...cleartext
        } = doc();
        expect(Object.keys(cleartext).filter((key) => !METADATA_KEYS.some((name) => name === key)))
          .to.deep.equal([]);
        const wire = JSON.stringify(cleartext);
        for (const key of PAYLOAD_KEYS) {
          expect(wire, `${name}: ${key} leaked`).to.not.include(`"${key}"`);
        }
      });
    });
  }

  // The version knowledge lives here, in the classes, and nowhere else: every
  // caller asks the spec, never its version.
  describe('answers what it can and cannot produce', () => {
    it('a sealed v9 has no canonical form and no content hash', () => {
      for (const name of names) {
        const spec = deserializeSpec(structuredClone(fixtures[name]), { chain: Chain.MAIN });
        expect(spec.toCanonical(), `${name}: nothing signs a node-sealed container`)
          .to.equal(null);
        expect(spec.contentHash(), `${name}: the hash is over the cleartext`)
          .to.equal(null);
      }
    });

    it('a cleartext v9 answers both', () => {
      const spec = fromSealedSource(sourceSpecs.maximal);
      expect(spec.toCanonical()).to.be.an('object');
      expect(spec.contentHash()).to.match(/^[0-9a-f]{64}$/);
    });

    // The asymmetry that makes a version check in a caller wrong: v8 seals
    // owner-side, so its ciphertext IS the form its owner signed.
    it('a sealed v8 still has a canonical form, and still no content hash', () => {
      const sealedV8 = productionSpecs.v8
        .find((/** @type {{enterprise?: unknown}} */ doc) => typeof doc.enterprise === 'string' && doc.enterprise !== '');
      expect(sealedV8, 'no sealed v8 in the corpus').to.not.equal(undefined);
      const spec = deserializeLegacySpec(sealedV8, { chain: Chain.MAIN });
      expect(spec.toCanonical()).to.be.an('object');
      expect(spec.toCanonical()?.['enterprise']).to.equal(sealedV8.enterprise);
      expect(spec.contentHash()).to.equal(null);
    });
  });

  // `maximal` is the only fixture that pins named replicas, and the reason the
  // name->node map is sealed at all: `placement` publishes WHICH nodes, and the
  // names of what runs on them stay inside the ciphertext.
  it('keeps replica names out of the cleartext', () => {
    const { encrypted, ...cleartext } = fixtures.maximal;
    const wire = JSON.stringify(cleartext);
    const replicas = Object.values(sourceSpecs.maximal.assignment)
      .flatMap((map) => Object.values(map).flat());
    expect(replicas.length).to.be.greaterThan(0);
    for (const replica of replicas) {
      expect(wire, `replica name ${replica} leaked`).to.not.include(replica);
    }
    // The nodes themselves are deliberately public — placement is the derived,
    // signed projection a scheduler reads without the key.
    expect(cleartext.placement.targetIps).to.have.length(3);
    expect(cleartext.placement.mode).to.equal('pinned');
  });

  // Everything below is about the AAD. It exists so a relayer cannot rewrite
  // the fields a node reads WITHOUT decrypting — `resources` above all, since
  // judging whether a node can host the app from the sealed form is that
  // field's whole purpose, and a reader that cannot decrypt cannot cross-check
  // it. These pass only because InsecureTestCryptoProvider binds the AAD for real.
  describe('the AAD binds the cleartext', () => {
    const rewrites = {
      name: 'rewritten-app',
      description: 'rewritten',
      owner: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
      instances: 99,
      ttl: 86400,
    };

    for (const [field, value] of Object.entries(rewrites)) {
      it(`rejects a rewritten ${field}`, async () => {
        const doc = structuredClone(fixtures.maximal);
        expect(doc[field], `${field} rewrite is a no-op`).to.not.equal(value);
        doc[field] = value;
        expectSealBroken(await rejection(readSealed(doc).decrypt(provider())), field);
      });
    }

    it('rejects a rewritten placement', async () => {
      const doc = structuredClone(fixtures.maximal);
      doc.placement = { ...doc.placement, dataCenter: false };
      expect(fixtures.maximal.placement.dataCenter).to.equal(true);
      expectSealBroken(await rejection(readSealed(doc).decrypt(provider())), 'placement');
    });

    it('rejects an understated resources summary', async () => {
      const doc = structuredClone(fixtures.maximal);
      doc.resources = { ...doc.resources, cpu: 0.1 };
      expectSealBroken(await rejection(readSealed(doc).decrypt(provider())), 'resources');
    });

    it('rejects a dropped resources summary', async () => {
      const doc = structuredClone(fixtures.maximal);
      delete doc.resources;
      expectSealBroken(await rejection(readSealed(doc).decrypt(provider())), 'dropped resources');
    });

    it('rejects a ciphertext lifted from another spec', async () => {
      const doc = structuredClone(fixtures.maximal);
      doc.encrypted = structuredClone(fixtures.minimal.encrypted);
      expectSealBroken(await rejection(readSealed(doc).decrypt(provider())), 'lifted ciphertext');
    });

    it('accepts the fixture untouched — the control', async () => {
      const err = await rejection(readSealed(structuredClone(fixtures.maximal))
        .decrypt(provider()));
      expect(err).to.equal(undefined);
    });
  });
});

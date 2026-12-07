import { assert, expect } from 'chai';
import { createRequire } from 'node:module';
import { Chain } from '@runonflux/flux-spec';
import { deserializeSpec, LegacySpecBase } from '../../src/index.js';

// Real messages of every version, committed: each one's spec as the network
// stores it, with the message's hash and height. The sealed ones are left out,
// as cancellation() is a cleartext spec's. Every spec on chain is the
// integration suite's (test/integration/cancellation.test.js).
const require = createRequire(import.meta.url);
const MESSAGES = require('../../../spec/test/fixtures/production-messages.json');
const SPECS = Object.values(MESSAGES).flat()
  .map((message) => ({ ...message.appSpecifications, hash: message.hash, height: message.height }));
const V1_SPECS = MESSAGES.v1.map((message) => message.appSpecifications);

/**
 * @param {import('@runonflux/flux-spec').SpecBlob} doc
 * @param {Chain} [chain]
 */
function load(doc, chain = Chain.MAIN) {
  return deserializeSpec(doc, { chain });
}

/**
 * @param {import('@runonflux/flux-spec').SpecBlob|undefined} doc
 * @param {Chain} [chain]
 * @returns {LegacySpecBase}
 */
function loadCleartext(doc, chain = Chain.MAIN) {
  assert.exists(doc, 'a spec to load');
  const spec = load(doc, chain);
  assert.instanceOf(spec, LegacySpecBase, 'a cleartext v1-v8 spec');
  return spec;
}

/** @param {number} version */
function byVersion(version) {
  return SPECS.filter((doc) => doc.version === version && load(doc) instanceof LegacySpecBase);
}

describe('cancellation() on v6-v8: the shortest term the chain sells', () => {
  for (const version of [6, 7, 8]) {
    describe(`v${version}, every cleartext spec in the sample`, () => {
      const docs = byVersion(version);

      it('has specs to check', () => {
        expect(docs).to.not.be.empty;
      });

      it('is a new spec of the same version, identical but for an expire of 1 block on mainnet', () => {
        for (const doc of docs) {
          const spec = loadCleartext(doc);
          const cancelled = spec.cancellation();
          expect(cancelled, doc.name).to.be.instanceOf(spec.constructor);
          expect(cancelled, doc.name).to.not.equal(spec);
          expect(cancelled.toCanonical(), doc.name).to.deep.equal({ ...spec.toCanonical(), expire: 1 });
        }
      });

      it('leaves the spec it was asked of unchanged', () => {
        for (const doc of docs) {
          const spec = loadCleartext(doc);
          spec.cancellation();
          expect(spec.expire, doc.name).to.equal(Reflect.get(doc, 'expire'));
        }
      });

      it('carries no hash or height: it is a new document, not the one on chain', () => {
        const spec = loadCleartext(docs[0]);
        expect(spec._fields()).to.include.keys('_hash', '_height');
        expect(spec.cancellation()._fields()).to.not.have.any.keys('_hash', '_height');
      });

      it('ends the app one block after the update is mined', () => {
        const cancelled = loadCleartext(docs[0]).cancellation();
        expect(cancelled.expiresAt({ registeredAt: null, height: 2500000 })).to.deep.equal({ height: 2500001 });
      });
    });
  }

  it('reads the shortest term on the spec\'s own chain', () => {
    const doc = byVersion(8)[0];
    const cancelled = loadCleartext(doc, Chain.named('labnet')).cancellation();
    assert.instanceOf(cancelled, LegacySpecBase, 'a v1-v8 cancellation is a v1-v8 spec');
    expect(cancelled.chain).to.equal(Chain.named('labnet'));
    expect(cancelled.expire).to.equal(1);
  });
});

describe('cancellation() on v1-v5: no term to shorten', () => {
  it('v1 refuses, naming its version', () => {
    expect(V1_SPECS).to.not.be.empty;
    const spec = loadCleartext(V1_SPECS[0]);
    expect(() => spec.cancellation()).to.throw('A v1 spec cannot express a cancellation');
  });

  for (const version of [2, 3, 4, 5]) {
    it(`v${version} refuses, naming its version`, () => {
      const spec = loadCleartext(byVersion(version)[0]);
      expect(() => spec.cancellation()).to.throw(`A v${version} spec cannot express a cancellation`);
    });
  }
});

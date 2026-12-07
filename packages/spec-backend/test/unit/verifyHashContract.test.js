/**
 * verifyHash returns `{valid}`, on every event class that has one. An object is
 * always truthy, so a caller writing `if (!event.verifyHash())` has a check that
 * never fires.
 *
 * The classes are discovered rather than listed, so a new event class is held to
 * this the day it is exported.
 */
import { assert, expect } from 'chai';
import { createRequire } from 'module';
import crypto from 'crypto';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import * as backend from '../../src/index.js';
import { SignedAppEventLegacy } from '../../src/event/SignedAppEventLegacy.js';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { SignedAppEvent } from '../../src/event/SignedAppEvent.js';
import { ConfirmedAppEvent } from '../../src/event/ConfirmedAppEvent.js';

const require = createRequire(import.meta.url);
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

// A v9 event, hashed the way the class hashes it, so verifyHash has something
// real to answer about rather than only something to reject.
const v9SpecBlob = {
  version: 9,
  name: 'hashcontract',
  description: 'fixture',
  owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['test@example.com'] },
  components: {
    web: {
      name: 'web',
      description: 'Web frontend',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      persistentStorage: {
        sizeGb: 10,
        mounts: { '/data': { source: 'data', destination: '/data' } },
      },
      ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
    },
  },
};

const TIMESTAMP = 1751628709048;
const TYPE = 'fluxappregister';
const APP_EVENT_VERSION = 2;
// Sixty-five bytes, the length of a signature in either encoding. Nothing here
// verifies it; the hash covers its bytes, so it has to decode.
const SIGNATURE = Buffer.alloc(65, 1).toString('base64');
const contentHash = FluxAppSpecV9.fromSubmission(v9SpecBlob, { chain: Chain.MAIN }).contentHash();
// The v2 payload spelled out, then the signature bytes: the hash the classes
// compute, written independently of the function that computes it.
const messageHash = crypto.createHash('sha256')
  .update(Buffer.from(`fluxappevent-${TYPE}:${APP_EVENT_VERSION}|${contentHash}|${TIMESTAMP}|1`, 'utf8'))
  .update(Buffer.from(SIGNATURE, 'base64'))
  .digest('hex');

const v9Message = {
  type: TYPE,
  version: APP_EVENT_VERSION,
  appSpecifications: v9SpecBlob,
  contentHash,
  hash: messageHash,
  timestamp: TIMESTAMP,
  extend: true,
  signature: SIGNATURE,
  txid: 'abc123def456',
  height: 2500000,
  valueSat: 1000000000,
  registeredAt: 1751628800,
};

/**
 * One live instance of each event class that carries a verifyHash, and the same
 * class read from the same message under another hash.
 */
function eventsUnderTest() {
  const legacyMessage = Object.values(productionMessages).flat()[0];
  assert.exists(legacyMessage, 'the production corpus holds a legacy message');
  /** @param {string} hash */
  const legacyWith = (hash) => ({ ...legacyMessage, hash });
  /** @param {string} hash */
  const v9With = (hash) => ({ ...v9Message, hash });
  return [
    {
      name: 'SignedAppEventLegacy',
      event: SignedAppEventLegacy.deserialize(legacyMessage, { chain: Chain.MAIN }),
      withHash: (/** @type {string} */ hash) => SignedAppEventLegacy.deserialize(legacyWith(hash), { chain: Chain.MAIN }),
    },
    {
      name: 'ConfirmedAppEventLegacy',
      event: ConfirmedAppEventLegacy.deserialize(legacyMessage, { chain: Chain.MAIN }),
      withHash: (/** @type {string} */ hash) => ConfirmedAppEventLegacy.deserialize(legacyWith(hash), { chain: Chain.MAIN }),
    },
    {
      name: 'SignedAppEvent',
      event: SignedAppEvent.deserialize(v9Message, { chain: Chain.MAIN }),
      withHash: (/** @type {string} */ hash) => SignedAppEvent.deserialize(v9With(hash), { chain: Chain.MAIN }),
    },
    {
      name: 'ConfirmedAppEvent',
      event: ConfirmedAppEvent.deserialize(v9Message, { chain: Chain.MAIN }),
      withHash: (/** @type {string} */ hash) => ConfirmedAppEvent.deserialize(v9With(hash), { chain: Chain.MAIN }),
    },
  ];
}

describe('verifyHash answers with an object, not a boolean', () => {
  it('every exported event class with a verifyHash is covered here', () => {
    // The discovery half: if a fourth class appears, this names it rather than
    // letting it inherit an untested contract.
    const exported = Object.entries(backend)
      .filter(([, value]) => typeof value === 'function' && value.prototype
        && typeof value.prototype.verifyHash === 'function')
      .map(([name]) => name);
    const covered = eventsUnderTest().map((e) => e.name);
    const missing = exported.filter((name) => !covered.includes(name));

    expect(exported.length, 'no class with a verifyHash was found at all').to.be.greaterThan(2);
    expect(missing, `event classes with an unchecked verifyHash: ${missing.join(', ')}`)
      .to.deep.equal([]);
  });

  for (const { name, event, withHash } of eventsUnderTest()) {
    describe(name, () => {
      it('returns an object carrying a boolean valid', () => {
        const result = event.verifyHash();
        expect(result, 'returned a bare value, not a result object').to.be.an('object');
        expect(result.valid).to.be.a('boolean');
      });

      it('verifies the fixture as written, so the tampered case below is a comparison', () => {
        // Without this, a fixture the class cannot hash makes both cases
        // answer invalid from the error path, and the next test holds for a
        // verifyHash that compares nothing.
        expect(event.verifyHash().valid).to.equal(true);
      });

      it('is truthy even when the hash is wrong, which is why the shape matters', () => {
        // Stated as the hazard rather than as trivia: this is what makes
        // `if (!event.verifyHash())` a check that never fires.
        const tampered = withHash('f'.repeat(64));
        const result = tampered.verifyHash();
        expect(result.valid, 'a wrong hash was reported valid').to.equal(false);
        expect(Boolean(result), 'the result object is falsy — the shape has changed')
          .to.equal(true);
      });
    });
  }
});

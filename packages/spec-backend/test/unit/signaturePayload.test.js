import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { computeMessageHash, computeMessageHashV2 } from '../../src/signature/signaturePayload.js';
import { buildSignaturePayloadV2, Chain } from '@runonflux/flux-spec';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { FluxAppSpecBase } from '@runonflux/flux-spec';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');

/** @typedef {(typeof messages)[keyof typeof messages][number]} ProductionMessage */

// Map version → fixture array
/** @type {Array<{version: string, message: ProductionMessage}>} */
const allMessages = [];
for (const [ver, msgs] of Object.entries(messages)) {
  for (const msg of msgs) {
    allMessages.push({ version: ver, message: msg });
  }
}

describe('computeMessageHash', () => {
  it('produces SHA-256 of payload + signature', () => {
    const spec = { version: 8, name: 'test' };
    const hash = computeMessageHash('fluxappregister', 1, spec, 1234567890, 'sig123');
    expect(hash).to.match(/^[a-f0-9]{64}$/);
  });
});

describe('ConfirmedAppEventLegacy.verifyHash — production messages', () => {
  for (const { version, message } of allMessages) {
    const specBlob = message.appSpecifications;

    it(`${version} — ${specBlob.name} (hash: ${message.hash.slice(0, 8)}...)`, () => {
      const event = ConfirmedAppEventLegacy.deserialize(message, { chain: Chain.MAIN });
      const result = event.verifyHash();
      expect(result.valid, `Hash verification failed for ${specBlob.name} v${specBlob.version}`).to.be.true;
    });
  }
});

describe('ConfirmedAppEventLegacy.verifySignature', () => {
  const firstMessage = () => {
    const entry = allMessages[0];
    assert.exists(entry, 'the corpus holds a message');
    return entry.message;
  };

  it('verifies against the provided signer', async () => {
    const msg = firstMessage();
    const specBlob = msg.appSpecifications;
    const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });

    /** @type {string|undefined} */
    let capturedPayload;
    /** @type {string|undefined} */
    let capturedAddress;
    /** @type {string|undefined} */
    let capturedSig;
    /**
     * @param {string} payload
     * @param {string} address
     * @param {string} signature
     */
    const mockVerify = async (payload, address, signature) => {
      capturedPayload = payload;
      capturedAddress = address;
      capturedSig = signature;
      return true;
    };

    const result = await event.verifySignature(mockVerify, [specBlob.owner]);
    expect(result.valid).to.be.true;
    expect(result.signer).to.equal(specBlob.owner);
    expect(capturedAddress).to.equal(specBlob.owner);
    expect(capturedSig).to.equal(msg.signature);
    expect(capturedPayload).to.include(msg.type);
    expect(capturedPayload).to.include(String(msg.timestamp));
  });

  it('tries signers in order and returns the first match', async () => {
    const msg = firstMessage();
    const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });

    const result = await event.verifySignature(
      async (payload, addr) => addr === 'second',
      ['first', 'second', 'third'],
    );
    expect(result.valid).to.be.true;
    expect(result.signer).to.equal('second');
  });

  it('returns false when no signer matches', async () => {
    const msg = firstMessage();
    const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });

    const result = await event.verifySignature(async () => false, ['nobody']);
    expect(result.valid).to.be.false;
    expect(result.signer).to.be.null;
  });

  it('throws when signers array is empty', async () => {
    const msg = firstMessage();
    const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });

    try {
      await event.verifySignature(async () => true, []);
      expect.fail('should have thrown');
    } catch (e) {
      assert.instanceOf(e, Error);
      expect(e.message).to.include('signers array is required');
    }
  });
});

// ── The v2 identity, pinned by literal ────────────────────────────────────
//
// Literals, computed once and written down, rather than recomputed the way the
// implementation does. If a change to the wire format is intended, these change
// deliberately; if it is not, they are the thing that notices.
describe('computeMessageHashV2 — the v9 message identity', () => {
  // Fixed inputs, so the expected digest is a constant and not a re-derivation.
  const TYPE = 'fluxappregister';
  const VERSION = 2;
  const CONTENT_HASH = 'a'.repeat(64);
  const TIMESTAMP = 1700000000000;
  const EXTEND = true;
  // 65 bytes: header 31, R = 32 x 0xfb, S = 32 x 0x7b
  const SIG = Buffer.concat([
    Buffer.from([31]), Buffer.alloc(32, 0xfb), Buffer.alloc(32, 0x7b),
  ]).toString('base64');

  it('is SHA-256 over the utf8 payload followed by the signature BYTES', () => {
    expect(computeMessageHashV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, EXTEND, SIG))
      .to.equal('67fadd58b764e92beadf8e95934f655b4e3f1bbd49939d3e1ad4ec37a418222c');
  });

  it('signs a payload whose field boundaries are in the encoding', () => {
    // Run together, `("fluxappupdate", 21)` and `("fluxappupdate2", 1)` would
    // build one payload, and a hash one character longer against a timestamp one
    // digit shorter another. Separated, neither shift is expressible.
    const shift = buildSignaturePayloadV2('fluxappupdate2', 1, CONTENT_HASH, TIMESTAMP, true);
    const honest = buildSignaturePayloadV2('fluxappupdate', 21, CONTENT_HASH, TIMESTAMP, true);
    expect(shift).to.not.equal(honest);

    const borrowed = buildSignaturePayloadV2(
      // @ts-expect-error a caller in plain JavaScript can pass the timestamp as a string
      TYPE, VERSION, `${CONTENT_HASH}1`, String(TIMESTAMP).slice(1), true,
    );
    expect(borrowed).to.not.equal(buildSignaturePayloadV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, true));
  });

  it('refuses to encode a field carrying the separator', () => {
    // Every field is a constrained type today, so this cannot fire from a
    // well-formed event. It exists so that stops being silently load-bearing:
    // a field that ever becomes free text has to be escaped, not concatenated.
    expect(() => buildSignaturePayloadV2('flux|update', VERSION, CONTENT_HASH, TIMESTAMP, true))
      .to.throw(/contains/);
  });

  it('refuses an extend flag that is not a boolean', () => {
    // "0" is truthy: a non-boolean would read differently in the payload and in
    // `assessV2Renewal`, so it is refused.
    for (const bad of ['0', 'no', 1, 0, [], {}, null, undefined]) {
      // @ts-expect-error a caller in plain JavaScript can pass a non-boolean
      expect(() => buildSignaturePayloadV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, bad),
        `extend=${JSON.stringify(bad) ?? String(bad)}`).to.throw(/must be a boolean/);
    }
    expect(() => buildSignaturePayloadV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, false)).to.not.throw();
  });

  it('gives one identity to every spelling of one signature', () => {
    // The hash reads the signature's BYTES, so each spelling below is one
    // message.
    const spellings = [
      SIG,
      SIG.replace(/=+$/, ''),
      `${SIG}==`,
      ` ${SIG}`,
      `${SIG}\n`,
      SIG.replace(/\+/g, '-').replace(/\//g, '_'),
      SIG + SIG,
    ];
    const identities = new Set(
      spellings.map((sig) => computeMessageHashV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, EXTEND, sig)),
    );
    expect(identities.size, 'every spelling is one message').to.equal(1);
  });

  it('still separates signatures whose bytes genuinely differ', () => {
    // the control: without it, a hash that ignored the signature entirely
    // would satisfy the test above
    const other = Buffer.from(Buffer.from(SIG, 'base64'));
    other[30] = (other[30] ?? 0) ^ 0x01;
    expect(computeMessageHashV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, EXTEND, other.toString('base64')))
      .to.not.equal(computeMessageHashV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, EXTEND, SIG));
  });

  it('refuses to identify a message whose signature is not a signature', () => {
    // A hash over the wrong input is worse than no hash: it names a message
    // that cannot exist. Callers that need a verdict rather than an error use
    // verifyHash(), which catches this and answers false.
    expect(() => computeMessageHashV2(TYPE, VERSION, CONTENT_HASH, TIMESTAMP, EXTEND, 'fakesig123'))
      .to.throw(/65-byte signature/);
  });
});

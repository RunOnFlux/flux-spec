import { assert, expect } from 'chai';
import { TransportCryptoProvider } from '../../src/transport/TransportCryptoProvider.js';
import {
  AttestedTransportKey, OwnerAuthorizedViewerKey, mintAttestedTransportKey, mintOwnerAuthorizedViewerKey,
} from '../../src/transport/recipient.js';

const KEY = new Uint8Array(32).fill(9);

/**
 * The Error `fn` rejects with, or null when it resolves.
 * @param {() => Promise<unknown>} fn
 */
async function refusal(fn) {
  try { await fn(); } catch (e) { assert.instanceOf(e, Error); return e; }
  return null;
}

describe('TransportCryptoProvider (abstract)', () => {
  it('cannot be instantiated directly', () => {
    expect(() => new TransportCryptoProvider()).to.throw(/abstract/);
  });

  it('a subclass that implements neither sealToKey nor open says so', async () => {
    class Noop extends TransportCryptoProvider {}
    const p = new Noop();
    const recipient = mintAttestedTransportKey({ publicKey: KEY, appName: 'a', fluxID: 'b', timestamp: 1 });
    // @ts-expect-error a caller in plain JavaScript can pass only the recipient
    expect((await refusal(() => p.seal({ recipient })))?.message).to.match(/Not implemented: sealToKey/);
    // @ts-expect-error a caller in plain JavaScript can pass no envelope
    expect((await refusal(() => p.open({})))?.message).to.match(/Not implemented: open/);
  });

  describe('seal', () => {
    /** A provider that hands back the arguments sealToKey receives in place of an envelope. */
    class Records extends TransportCryptoProvider {
      /**
       * @override
       * @param {{plaintext: Uint8Array, aad: Uint8Array, publicKey: Uint8Array, info: string}} args
       * @returns {Promise<import('../../src/transport/TransportEnvelope.js').TransportEnvelope>}
       */
      async sealToKey(args) { return /** @type {import('../../src/transport/TransportEnvelope.js').TransportEnvelope} */ (/** @type {unknown} */ (args)); }
    }

    it('hands a verified recipient\'s key to sealToKey, for either kind of recipient', async () => {
      for (const recipient of [
        mintAttestedTransportKey({ publicKey: KEY, appName: 'a', fluxID: 'b', timestamp: 1 }),
        mintOwnerAuthorizedViewerKey({ publicKey: KEY, appName: 'a', owner: 'o', timestamp: 1 }),
      ]) {
        const args = await new Records().seal({
          plaintext: new Uint8Array([1]), aad: new Uint8Array([2]), recipient, info: 'i',
        });
        expect(args).to.deep.equal({
          plaintext: new Uint8Array([1]), aad: new Uint8Array([2]), publicKey: KEY, info: 'i',
        });
      }
    });

    it('refuses key bytes, a lookalike, and nothing at all', async () => {
      for (const recipient of [KEY, { publicKey: KEY }, undefined]) {
        // @ts-expect-error a caller in plain JavaScript can pass key bytes, a lookalike or nothing as the recipient
        expect((await refusal(() => new Records().seal({ plaintext: new Uint8Array(1), recipient })))?.message)
          .to.match(/not key bytes/);
      }
    });

    it('cannot be handed a recipient built around the verifying functions', async () => {
      // @ts-expect-error a caller in plain JavaScript can construct a recipient around the verifying functions
      expect(() => new AttestedTransportKey(Symbol('mint'), { publicKey: KEY })).to.throw(/obtained only by verifying/);
      // @ts-expect-error a caller in plain JavaScript can construct a recipient around the verifying functions
      expect(() => new OwnerAuthorizedViewerKey(undefined, { publicKey: KEY })).to.throw(/obtained only by verifying/);
      const forged = Object.create(AttestedTransportKey.prototype);
      // @ts-expect-error a caller in plain JavaScript can pass a forged recipient and leave out the aad and info
      expect(await refusal(() => new Records().seal({ plaintext: new Uint8Array(1), recipient: forged }))).to.be.an('error');
    });
  });

  it('a recipient hands out a copy of its key', () => {
    const recipient = mintOwnerAuthorizedViewerKey({ publicKey: KEY, appName: 'a', owner: 'o', timestamp: 1 });
    recipient.publicKey[0] = 0;
    expect(recipient.publicKey).to.deep.equal(KEY);
    expect(Object.isFrozen(recipient)).to.equal(true);
  });
});

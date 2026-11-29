import { expect } from 'chai';
import { TransportCryptoProvider } from '../../src/transport/TransportCryptoProvider.js';
import {
  AttestedTransportKey, OwnerAuthorizedViewerKey, mintAttestedTransportKey, mintOwnerAuthorizedViewerKey,
} from '../../src/transport/recipient.js';

const KEY = new Uint8Array(32).fill(9);

async function refusal(fn) {
  try { await fn(); } catch (e) { return e; }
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
    expect((await refusal(() => p.seal({ recipient })))?.message).to.match(/Not implemented: sealToKey/);
    expect((await refusal(() => p.open({})))?.message).to.match(/Not implemented: open/);
  });

  describe('seal', () => {
    class Records extends TransportCryptoProvider {
      async sealToKey(args) { return args; }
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
        expect((await refusal(() => new Records().seal({ plaintext: new Uint8Array(1), recipient })))?.message)
          .to.match(/not key bytes/);
      }
    });

    it('cannot be handed a recipient built around the verifying functions', async () => {
      expect(() => new AttestedTransportKey(Symbol('mint'), { publicKey: KEY })).to.throw(/obtained only by verifying/);
      expect(() => new OwnerAuthorizedViewerKey(undefined, { publicKey: KEY })).to.throw(/obtained only by verifying/);
      const forged = Object.create(AttestedTransportKey.prototype);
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

import { assert, expect } from 'chai';
import { authorizeViewerKey, buildViewerKeyMessage, OwnerAuthorizedViewerKey } from '@runonflux/flux-spec';
import { verifySignature } from '../../src/index.js';
import { TestNodeKey } from '../../src/testing/index.js';

// The owner signs a viewer key the way a wallet signs any text; a node checks it
// with the same owner-signature check it applies to every app message.
describe('a viewer key signed by the app\'s owner', () => {
  const owner = TestNodeKey.generate();
  const publicKey = new Uint8Array(32).fill(3);
  const timestamp = Math.floor(Date.now() / 1000);
  const message = buildViewerKeyMessage({ appName: 'myapp', publicKey, timestamp });

  it('authorizes the key under the owner\'s address', async () => {
    const signature = await owner.sign(message);
    const key = await authorizeViewerKey({
      appName: 'myapp', owner: owner.address, publicKey, timestamp, signature, maxAgeMs: 60_000,
    }, verifySignature);
    assert.instanceOf(key, OwnerAuthorizedViewerKey);
    expect(key.publicKey).to.deep.equal(publicKey);
  });

  it('refuses a signature by anyone else, or over another key or app', async () => {
    const stranger = TestNodeKey.generate();
    /**
     * @param {TestNodeKey} signer
     * @param {Partial<Parameters<typeof authorizeViewerKey>[0]>} [overrides]
     */
    const authorize = async (signer, overrides = {}) => authorizeViewerKey({
      appName: 'myapp', owner: owner.address, publicKey, timestamp, signature: await signer.sign(message), maxAgeMs: 60_000, ...overrides,
    }, verifySignature);
    expect(await authorize(stranger), 'signed by another key').to.equal(null);
    expect(await authorize(owner, { publicKey: new Uint8Array(32).fill(4) }), 'another viewer key').to.equal(null);
    expect(await authorize(owner, { appName: 'otherapp' }), 'another app').to.equal(null);
  });
});

import { expect } from 'chai';
import { Chain, OpenedSpec } from '@runonflux/flux-spec';
import { EnterpriseSealProvider } from '@runonflux/flux-spec-crypto';
import { SealedSpecV8, deserializeSpec, FluxAppSpecV8 } from '../../src/index.js';

const { subtle } = globalThis.crypto;

// A private v8 app written by a client: its OpenedSpec sealed with the client's
// sealer, signed as `serialize()` returns it.
describe('a v8 enterprise spec sealed by a client', () => {
  /** @type {CryptoKey} */
  let node;
  /** @type {EnterpriseSealProvider} */
  let sealer;
  before(async () => {
    const pair = await subtle.generateKey(
      { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['encrypt', 'decrypt'],
    );
    node = pair.privateKey;
    sealer = await EnterpriseSealProvider.fromPublicKey(
      Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64'),
    );
  });

  const cleartext = () => FluxAppSpecV8.fromPrivateSubmission({
    version: 8,
    name: 'privateapp',
    description: 'a private app',
    owner: '19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD',
    compose: [{
      name: 'web', description: 'w', repotag: 'nginx:1.27', ports: [31443],
      domains: [''], environmentParameters: ['SECRET=1'], commands: [], containerPorts: [443],
      containerData: '/data', cpu: 0.1, ram: 100, hdd: 1, repoauth: '',
    }],
    instances: 3, contacts: ['owner@example.com'], geolocation: [], expire: 88000, nodes: [], staticip: false,
  }, { chain: Chain.MAIN });

  /**
   * What a node recovers from the blob.
   * @param {unknown} enterprise - the sealed wire form's `enterprise`
   */
  async function openAsANode(enterprise) {
    if (typeof enterprise !== 'string') throw new TypeError('the sealed form carries no enterprise blob');
    const blob = Buffer.from(enterprise, 'base64');
    const keyText = new TextDecoder().decode(await subtle.decrypt({ name: 'RSA-OAEP' }, node, blob.subarray(0, 256)));
    const aesKey = await subtle.importKey('raw', Buffer.from(keyText, 'base64'), 'AES-GCM', false, ['decrypt']);
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(256, 268) }, aesKey, blob.subarray(268));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  it('serializes to the sealed v8 wire form, its contents only in the blob', async () => {
    const spec = cleartext();
    const doc = (await spec.seal(sealer)).serialize();
    expect(doc.compose).to.deep.equal([]);
    expect(doc.contacts).to.deep.equal([]);
    expect(doc.expire).to.equal(88000);
    expect(JSON.stringify(doc)).to.not.include('SECRET=1');
    const opened = await openAsANode(doc.enterprise);
    expect(opened.compose).to.deep.equal(spec.toCanonical().compose);
    expect(opened.contacts).to.deep.equal(['owner@example.com']);
  });

  it('reads back as a sealed v8 spec whose signed form is what was serialized', async () => {
    const doc = (await cleartext().seal(sealer)).serialize();
    const read = deserializeSpec(doc, { chain: Chain.MAIN });
    expect(read).to.be.instanceOf(SealedSpecV8);
    expect(read.toCanonical()).to.deep.equal(doc);
  });

  it('seals the cancellation of a private app the same way', async () => {
    const cancelled = cleartext().cancellation();
    const doc = (await cancelled.seal(sealer)).serialize();
    expect(doc.expire).to.equal(cancelled.toCanonical().expire);
    expect(doc.expire).to.be.lessThan(88000);
    expect((await openAsANode(doc.enterprise)).compose).to.deep.equal(cancelled.toCanonical().compose);
  });
});

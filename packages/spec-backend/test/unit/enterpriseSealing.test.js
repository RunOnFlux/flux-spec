import { assert, expect } from 'chai';
import { Chain, CryptoProvider, OpenedSpec } from '@runonflux/flux-spec';
import { RsaWrapProvider } from '@runonflux/flux-spec-crypto';
import {
  SealedSpecV8, deserializeSpec, FluxAppSpecV8, RegisteredSpec,
} from '../../src/index.js';

const { subtle } = globalThis.crypto;

// A private v8 app written by a client: its OpenedSpec sealed with the client's
// sealer, signed as `serialize()` returns it.
describe('a v8 enterprise spec sealed by a client', () => {
  /** @type {CryptoKey} */
  let node;
  /** @type {RsaWrapProvider} */
  let sealer;
  before(async () => {
    const pair = await subtle.generateKey(
      { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['encrypt', 'decrypt'],
    );
    node = pair.privateKey;
    sealer = await RsaWrapProvider.fromPublicKey(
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

// The owner reads a private v8 app back over the enterprise-key channel: the
// client sends a one-off AES key wrapped to the node key, and the node answers
// with the stored record, its contents sealed under that key. Both nodes' answers
// are built here as their code builds them.
describe('a private v8 app read back by its owner', () => {
  /** @type {CryptoKey} */
  let nodeKey;
  /** @type {string} */
  let spki;
  before(async () => {
    const pair = await subtle.generateKey(
      { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['encrypt', 'decrypt'],
    );
    nodeKey = pair.privateKey;
    spki = Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64');
  });

  const original = () => FluxAppSpecV8.fromPrivateSubmission({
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
   * The stored record of the app, sealed to the node as a client seals it.
   * @param {OpenedSpec} spec
   */
  async function storedRecord(spec) {
    const sealed = await spec.seal(await RsaWrapProvider.fromPublicKey(spki));
    return { ...sealed.serialize(), hash: 'a'.repeat(64), height: 2_000_000 };
  }

  /**
   * An RSA-wrapped AES key unwrapped as a node does: the RSA plaintext is the key's base64 text.
   * @param {Uint8Array} wrapped
   */
  async function unwrap(wrapped) {
    const text = new TextDecoder().decode(await subtle.decrypt({ name: 'RSA-OAEP' }, nodeKey, new Uint8Array(wrapped)));
    return subtle.importKey('raw', Buffer.from(text, 'base64'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  /** The node's storage provider: opens a blob sealed to its key. */
  class NodeStorage extends CryptoProvider {
    /**
     * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted
     * @returns {Promise<Uint8Array>}
     * @override
     */
    async decrypt(encrypted) {
      const blob = Buffer.from(encrypted.ciphertext, 'base64');
      const key = await unwrap(blob.subarray(0, 256));
      return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(256, 268) }, key, blob.subarray(268)));
    }
  }

  /**
   * The node's view provider: seals toward the key the viewer sent, `nonce ‖ ciphertext ‖ tag`.
   */
  class NodeView extends CryptoProvider {
    /** @param {string} header */
    constructor(header) {
      super();
      this.header = header;
    }

    /**
     * @param {Uint8Array<ArrayBuffer>} plaintext
     * @returns {Promise<{algorithm: string, ciphertext: string}>}
     * @override
     */
    async encrypt(plaintext) {
      const key = await unwrap(Buffer.from(this.header, 'base64'));
      const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext));
      return { algorithm: 'AES-256-GCM', ciphertext: Buffer.concat([nonce, sealed]).toString('base64') };
    }
  }

  /**
   * Released FluxOS's answer: the record, `enterprise` replaced by its contacts and
   * compose sealed under the viewer's key, `compose` and `contacts` blanked.
   * @param {Record<string, unknown>} record
   * @param {string} header
   */
  async function releasedAnswer(record, header) {
    const stored = JSON.parse(new TextDecoder().decode(await new NodeStorage().decrypt({ algorithm: 'AES-256-GCM', ciphertext: String(record['enterprise']) })));
    const view = await new NodeView(header).encrypt(new TextEncoder().encode(JSON.stringify({ contacts: stored.contacts, compose: stored.compose })));
    return { ...record, enterprise: view.ciphertext, contacts: [], compose: [] };
  }

  /**
   * FluxOS v9's answer: the registered record and the opened spec resealed through the view provider.
   * @param {Record<string, unknown>} record
   * @param {string} header
   */
  async function v9NodeAnswer(record, header) {
    const { spec } = RegisteredSpec.deserialize(record, { chain: Chain.MAIN });
    assert.instanceOf(spec, SealedSpecV8);
    const opened = await spec.decrypt(new NodeStorage());
    const registered = RegisteredSpec.deserialize(record, { chain: Chain.MAIN });
    return { ...registered.serialize(), ...(await opened.seal(new NodeView(header))).serialize() };
  }

  const answers = { 'released FluxOS': releasedAnswer, 'FluxOS v9': v9NodeAnswer };
  for (const [nodeName, answerOf] of Object.entries(answers)) {
    it(`opens ${nodeName}'s answer into the owner's OpenedSpec, the contents as sealed`, async () => {
      const spec = original();
      const viewer = await RsaWrapProvider.fromPublicKey(spki);
      const answer = await answerOf(await storedRecord(spec), await viewer.viewKey());
      const { spec: sealed } = RegisteredSpec.deserialize(answer, { chain: Chain.MAIN });
      assert.instanceOf(sealed, SealedSpecV8);
      const opened = await sealed.decrypt(viewer);
      expect(opened).to.be.instanceOf(OpenedSpec);
      expect(opened.isEncrypted).to.equal(true);
      expect(opened.sealed).to.equal(false);
      expect(opened.toCanonical()).to.deep.equal(spec.toCanonical());
    });
  }

  it('reads the same as its owner\'s spec when the owner\'s document carries the public marker', async () => {
    const owners = FluxAppSpecV8.fromPrivateSubmission({ ...original().toCanonical(), enterprise: '' }, { chain: Chain.MAIN });
    expect(owners.toCanonical()).to.not.have.property('enterprise');
    const viewer = await RsaWrapProvider.fromPublicKey(spki);
    const answer = await releasedAnswer(await storedRecord(owners), await viewer.viewKey());
    const { spec: sealed } = RegisteredSpec.deserialize(answer, { chain: Chain.MAIN });
    assert.instanceOf(sealed, SealedSpecV8);
    expect((await sealed.decrypt(viewer)).toCanonical()).to.deep.equal(owners.toCanonical());
  });

  it('does not open an answer sealed under another viewer\'s key', async () => {
    const record = await storedRecord(original());
    const viewer = await RsaWrapProvider.fromPublicKey(spki);
    const other = await RsaWrapProvider.fromPublicKey(spki);
    const answer = await releasedAnswer(record, await other.viewKey());
    await viewer.viewKey();
    const { spec: sealed } = RegisteredSpec.deserialize(answer, { chain: Chain.MAIN });
    assert.instanceOf(sealed, SealedSpecV8);
    let refusal = null;
    try { await sealed.decrypt(viewer); } catch (e) { refusal = e; }
    expect(refusal).to.be.instanceOf(Error);
    expect(refusal instanceof Error ? refusal.message : '').to.match(/does not open under this provider's view key/);
  });
});

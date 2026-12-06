import { expect } from 'chai';
import { CryptoProvider } from '@runonflux/flux-spec';
import { RsaWrapProvider } from '../src/index.js';

const { subtle } = globalThis.crypto;

/** @param {number} [modulusLength] */
async function nodeKeypair(modulusLength = 2048) {
  const pair = await subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['encrypt', 'decrypt'],
  );
  const spki = Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64');
  const lines = spki.match(/.{1,64}/g);
  if (!lines) throw new Error('an exported SPKI key is never empty');
  return { privateKey: pair.privateKey, spki, pem: `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----\n` };
}

/**
 * Open a blob the way FluxOS's legacy provider does: the first 256 bytes are the
 * RSA block, whose plaintext is the base64 text of the AES key; then a 12-byte
 * nonce, the ciphertext and a 16-byte tag.
 *
 * @param {string} ciphertext - the blob, base64
 * @param {CryptoKey} privateKey
 * @returns {Promise<Uint8Array>}
 */
async function openAsANode(ciphertext, privateKey) {
  const blob = Buffer.from(ciphertext, 'base64');
  const keyText = new TextDecoder().decode(await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, blob.subarray(0, 256)));
  const aesKey = await subtle.importKey('raw', Buffer.from(keyText, 'base64'), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(256, 268) }, aesKey, blob.subarray(268)));
}

/**
 * Unwrap a view key the way a node does: RSA-OAEP decrypt, then base64-decode the
 * text it returns into the AES key.
 *
 * @param {string} header - the `enterprise-key` header, base64
 * @param {CryptoKey} privateKey
 * @returns {Promise<Uint8Array>}
 */
async function unwrapAsANode(header, privateKey) {
  const keyText = new TextDecoder().decode(await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, Buffer.from(header, 'base64')));
  return new Uint8Array(Buffer.from(keyText, 'base64'));
}

/**
 * Answer a view the way a node does: `nonce ‖ ciphertext ‖ tag` under the
 * viewer's key, base64.
 *
 * @param {Uint8Array} aesKey
 * @param {Uint8Array} plaintext
 * @returns {Promise<string>}
 */
async function answerAsANode(aesKey, plaintext) {
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await subtle.importKey('raw', new Uint8Array(aesKey), 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new Uint8Array(plaintext)));
  return Buffer.concat([nonce, sealed]).toString('base64');
}

/**
 * The error `fn` throws or rejects with; null when it does neither.
 * @param {() => unknown} fn
 * @returns {Promise<Error | null>}
 */
async function refusal(fn) {
  try { await fn(); } catch (e) {
    if (e instanceof Error) return e;
    throw e;
  }
  return null;
}

describe('RsaWrapProvider', () => {
  /** @type {Awaited<ReturnType<typeof nodeKeypair>>} */
  let node;
  before(async () => { node = await nodeKeypair(); });

  it('is a CryptoProvider', async () => {
    expect(await RsaWrapProvider.fromPublicKey(node.spki)).to.be.instanceOf(CryptoProvider);
  });

  /** @type {Array<'spki' | 'pem'>} */
  const forms = ['spki', 'pem'];
  for (const form of forms) {
    it(`seals what a node opens, from a key given as ${form}`, async () => {
      const provider = await RsaWrapProvider.fromPublicKey(node[form]);
      const plaintext = new TextEncoder().encode('{"compose":[],"contacts":["a@b.c"]}');
      const sealed = await provider.encrypt(plaintext);
      expect(Object.keys(sealed).sort()).to.deep.equal(['algorithm', 'ciphertext']);
      expect(sealed.algorithm).to.equal('AES-256-GCM');
      expect(Buffer.from(sealed.ciphertext, 'base64')).to.have.length(256 + 12 + plaintext.length + 16);
      expect(await openAsANode(sealed.ciphertext, node.privateKey)).to.deep.equal(plaintext);
    });
  }

  it('wraps a fresh AES key and nonce every time', async () => {
    const provider = await RsaWrapProvider.fromPublicKey(node.spki);
    const plaintext = new TextEncoder().encode('same');
    const [a, b] = [await provider.encrypt(plaintext), await provider.encrypt(plaintext)];
    const blobA = Buffer.from(a.ciphertext, 'base64');
    const blobB = Buffer.from(b.ciphertext, 'base64');
    expect(blobA.subarray(256, 268).equals(blobB.subarray(256, 268)), 'nonce').to.equal(false);
    expect(blobA.subarray(268).equals(blobB.subarray(268)), 'ciphertext').to.equal(false);
  });

  it('refuses authenticated data, which a v8 blob cannot carry', async () => {
    const provider = await RsaWrapProvider.fromPublicKey(node.spki);
    // @ts-expect-error a caller in plain JavaScript can pass authenticated data
    const err = await refusal(() => provider.encrypt(new Uint8Array([1]), new Uint8Array([2])));
    expect(err?.message).to.match(/binds no authenticated data/);
  });

  describe('the owner view', () => {
    const contents = new TextEncoder().encode('{"contacts":["a@b.c"],"compose":[]}');

    it('sends a view key a node unwraps to 32 bytes, and opens what the node seals under it', async () => {
      const viewer = await RsaWrapProvider.fromPublicKey(node.spki);
      const aesKey = await unwrapAsANode(await viewer.viewKey(), node.privateKey);
      expect(aesKey).to.have.length(32);
      const answer = await answerAsANode(aesKey, contents);
      expect(await viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: answer })).to.deep.equal(contents);
    });

    it('makes a fresh key every time, and opens only an answer under its last one', async () => {
      const viewer = await RsaWrapProvider.fromPublicKey(node.spki);
      const first = await unwrapAsANode(await viewer.viewKey(), node.privateKey);
      const second = await unwrapAsANode(await viewer.viewKey(), node.privateKey);
      expect(Buffer.from(first).equals(Buffer.from(second))).to.equal(false);
      const stale = await answerAsANode(first, contents);
      expect((await refusal(() => viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: stale })))?.message)
        .to.match(/does not open under this provider's view key/);
      expect(await viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: await answerAsANode(second, contents) }))
        .to.deep.equal(contents);
    });

    it('refuses an answer another viewer\'s key sealed, or whose bytes were altered', async () => {
      const viewer = await RsaWrapProvider.fromPublicKey(node.spki);
      const other = await RsaWrapProvider.fromPublicKey(node.spki);
      const answer = await answerAsANode(await unwrapAsANode(await viewer.viewKey(), node.privateKey), contents);
      await other.viewKey();
      expect((await refusal(() => other.decrypt({ algorithm: 'AES-256-GCM', ciphertext: answer })))?.message)
        .to.match(/does not open/);
      const altered = Buffer.from(answer, 'base64');
      altered.writeUInt8(altered.readUInt8(20) ^ 1, 20);
      expect((await refusal(() => viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: altered.toString('base64') })))?.message)
        .to.match(/does not open/);
    });

    it('opens nothing before it has sent a view key, and cannot open what it sealed to the node', async () => {
      const viewer = await RsaWrapProvider.fromPublicKey(node.spki);
      const sealed = await viewer.encrypt(contents);
      expect((await refusal(() => viewer.decrypt(sealed)))?.message).to.match(/no view key/);
      await viewer.viewKey();
      expect((await refusal(() => viewer.decrypt(sealed)))?.message).to.match(/does not open/);
    });

    it('refuses authenticated data, an answer too short to hold a nonce and tag, and one that is not base64', async () => {
      const viewer = await RsaWrapProvider.fromPublicKey(node.spki);
      await viewer.viewKey();
      // @ts-expect-error a caller in plain JavaScript can pass authenticated data
      const withAad = await refusal(() => viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: 'AAAA' }, new Uint8Array([2])));
      expect(withAad?.message).to.match(/binds no authenticated data/);
      const short = Buffer.alloc(27).toString('base64');
      expect((await refusal(() => viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: short })))?.message)
        .to.match(/nonce, ciphertext and tag/);
      expect((await refusal(() => viewer.decrypt({ algorithm: 'AES-256-GCM', ciphertext: '%%%' })))?.message)
        .to.match(/nonce, ciphertext and tag/);
    });
  });

  it('refuses a key that is not RSA-2048', async () => {
    const small = await nodeKeypair(1024);
    const provider = await RsaWrapProvider.fromPublicKey(small.spki);
    expect((await refusal(() => provider.encrypt(new Uint8Array([1]))))?.message).to.match(/256-byte RSA block/);
  });

  it('refuses a missing key, a key that is not an RSA-OAEP public key, and a non-byte plaintext', async () => {
    expect((await refusal(() => RsaWrapProvider.fromPublicKey('')))?.message).to.match(/PEM or base64/);
    const hmac = await subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    expect(() => new RsaWrapProvider(hmac)).to.throw(/RSA-OAEP public CryptoKey/);
    const provider = await RsaWrapProvider.fromPublicKey(node.spki);
    // @ts-expect-error a caller in plain JavaScript can pass a non-byte plaintext
    expect((await refusal(() => provider.encrypt('text')))?.message).to.match(/Uint8Array/);
  });
});

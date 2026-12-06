import { expect } from 'chai';
import { CryptoProvider } from '@runonflux/flux-spec';
import { EnterpriseSealProvider } from '../src/index.js';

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

describe('EnterpriseSealProvider', () => {
  /** @type {Awaited<ReturnType<typeof nodeKeypair>>} */
  let node;
  before(async () => { node = await nodeKeypair(); });

  it('is a CryptoProvider', async () => {
    expect(await EnterpriseSealProvider.fromPublicKey(node.spki)).to.be.instanceOf(CryptoProvider);
  });

  /** @type {Array<'spki' | 'pem'>} */
  const forms = ['spki', 'pem'];
  for (const form of forms) {
    it(`seals what a node opens, from a key given as ${form}`, async () => {
      const provider = await EnterpriseSealProvider.fromPublicKey(node[form]);
      const plaintext = new TextEncoder().encode('{"compose":[],"contacts":["a@b.c"]}');
      const sealed = await provider.encrypt(plaintext);
      expect(Object.keys(sealed).sort()).to.deep.equal(['algorithm', 'ciphertext']);
      expect(sealed.algorithm).to.equal('AES-256-GCM');
      expect(Buffer.from(sealed.ciphertext, 'base64')).to.have.length(256 + 12 + plaintext.length + 16);
      expect(await openAsANode(sealed.ciphertext, node.privateKey)).to.deep.equal(plaintext);
    });
  }

  it('wraps a fresh AES key and nonce every time', async () => {
    const provider = await EnterpriseSealProvider.fromPublicKey(node.spki);
    const plaintext = new TextEncoder().encode('same');
    const [a, b] = [await provider.encrypt(plaintext), await provider.encrypt(plaintext)];
    const blobA = Buffer.from(a.ciphertext, 'base64');
    const blobB = Buffer.from(b.ciphertext, 'base64');
    expect(blobA.subarray(256, 268).equals(blobB.subarray(256, 268)), 'nonce').to.equal(false);
    expect(blobA.subarray(268).equals(blobB.subarray(268)), 'ciphertext').to.equal(false);
  });

  it('refuses authenticated data, which a v8 blob cannot carry', async () => {
    const provider = await EnterpriseSealProvider.fromPublicKey(node.spki);
    // @ts-expect-error a caller in plain JavaScript can pass authenticated data
    const err = await refusal(() => provider.encrypt(new Uint8Array([1]), new Uint8Array([2])));
    expect(err?.message).to.match(/binds no authenticated data/);
  });

  it('refuses to open anything', async () => {
    const provider = await EnterpriseSealProvider.fromPublicKey(node.spki);
    const sealed = await provider.encrypt(new Uint8Array([1]));
    expect((await refusal(() => provider.decrypt(sealed)))?.message).to.match(/cannot open/);
  });

  it('refuses a key that is not RSA-2048', async () => {
    const small = await nodeKeypair(1024);
    const provider = await EnterpriseSealProvider.fromPublicKey(small.spki);
    expect((await refusal(() => provider.encrypt(new Uint8Array([1]))))?.message).to.match(/256-byte RSA block/);
  });

  it('refuses a missing key, a key that is not an RSA-OAEP public key, and a non-byte plaintext', async () => {
    expect((await refusal(() => EnterpriseSealProvider.fromPublicKey('')))?.message).to.match(/PEM or base64/);
    const hmac = await subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    expect(() => new EnterpriseSealProvider(hmac)).to.throw(/RSA-OAEP public CryptoKey/);
    const provider = await EnterpriseSealProvider.fromPublicKey(node.spki);
    // @ts-expect-error a caller in plain JavaScript can pass a non-byte plaintext
    expect((await refusal(() => provider.encrypt('text')))?.message).to.match(/Uint8Array/);
  });
});

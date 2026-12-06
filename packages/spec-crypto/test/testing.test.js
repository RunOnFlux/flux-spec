import { expect } from 'chai';
import { assertBindsAad, base64ToBytes } from '@runonflux/flux-spec';

// The `/testing` subpath ships providers that seal with a key published in every
// tarball. Two things keep them from becoming a production import: the name, and
// being unreachable from the main entry. Both are pinned here.
describe('the /testing entry point', () => {
  it('is not reachable from the main entry', async () => {
    const main = await import('../src/index.js');
    expect(Object.keys(main).filter((name) => /Insecure/.test(name))).to.deep.equal([]);
  });

  it('exports exactly what it means to, and nothing more', async () => {
    const testing = await import('../src/testing/index.js');
    expect(Object.keys(testing).sort()).to.deep.equal([
      'InsecureLegacyTestCryptoProvider', 'InsecureTestCryptoProvider', 'TestTransportNode', 'buildSessionGrantVectors',
    ]);
  });
});

describe('InsecureTestCryptoProvider', () => {
  it('binds the AAD it is given', async () => {
    const { InsecureTestCryptoProvider } = await import('../src/testing/index.js');
    await assertBindsAad(new InsecureTestCryptoProvider());
  });

  it('seals for real into the v9 shape, with the nonce and tag beside the ciphertext', async () => {
    const { InsecureTestCryptoProvider } = await import('../src/testing/index.js');
    const provider = new InsecureTestCryptoProvider();
    const plaintext = new TextEncoder().encode('{"components":{}}');
    const aad = new TextEncoder().encode('bound');

    const sealed = await provider.encrypt(plaintext, aad);
    expect(sealed.algorithm).to.equal('AES-256-GCM');
    expect(base64ToBytes(sealed.nonce)).to.have.length(12);
    expect(base64ToBytes(sealed.tag)).to.have.length(16);
    expect(base64ToBytes(sealed.ciphertext)).to.have.length(plaintext.length);
    expect(sealed.ciphertext).to.not.equal(Buffer.from(plaintext).toString('base64'));
    expect(await provider.decrypt(sealed, aad)).to.deep.equal(plaintext);
  });
});

describe('InsecureTestCryptoProvider on a payload without its nonce and tag', () => {
  it('refuses it by name', async () => {
    const { InsecureTestCryptoProvider } = await import('../src/testing/index.js');
    /** @type {unknown} */
    let error;
    try {
      await new InsecureTestCryptoProvider().decrypt({ algorithm: 'AES-256-GCM', ciphertext: 'AAAA' });
    } catch (e) { error = e; }
    expect(error).to.be.an('error');
    expect(error instanceof Error ? error.message : error).to.match(/no nonce and tag/);
  });
});

// v8 stores a sealed spec as ONE opaque `enterprise` string, so a nonce and tag
// returned beside the ciphertext would be dropped at storage. The legacy provider
// packs them inside the blob.
describe('InsecureLegacyTestCryptoProvider', () => {
  it('packs nonce, tag and ciphertext into the one string v8 stores, and opens it', async () => {
    const { InsecureLegacyTestCryptoProvider } = await import('../src/testing/index.js');
    const provider = new InsecureLegacyTestCryptoProvider();
    const plaintext = new TextEncoder().encode('{"compose":[],"contacts":[]}');

    const sealed = await provider.encrypt(plaintext);
    expect(Object.keys(sealed).sort()).to.deep.equal(['algorithm', 'ciphertext']);
    expect(base64ToBytes(sealed.ciphertext)).to.have.length(12 + 16 + plaintext.length);
    expect(await provider.decrypt({ algorithm: sealed.algorithm, ciphertext: sealed.ciphertext }))
      .to.deep.equal(plaintext);
  });

  it('refuses a blob too short to carry a nonce and tag', async () => {
    const { InsecureLegacyTestCryptoProvider } = await import('../src/testing/index.js');
    /** @type {unknown} */
    let error;
    try {
      await new InsecureLegacyTestCryptoProvider().decrypt({ algorithm: 'AES-256-GCM', ciphertext: 'AAAA' });
    } catch (e) { error = e; }
    expect(error).to.be.an('error');
    expect(error instanceof Error ? error.message : error).to.match(/too short/);
  });
});

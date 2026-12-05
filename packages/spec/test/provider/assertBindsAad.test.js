import { expect } from 'chai';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CryptoProvider, assertBindsAad } from '../../src/index.js';

/**
 * `assertBindsAad` is how a provider written in another package or repository
 * proves it binds the AAD it is given. These tests are about the probe: it must
 * pass a provider that binds, and fail each way a provider can get it wrong.
 */
describe('assertBindsAad', () => {
  it('passes a provider that binds the AAD', async () => {
    const key = randomBytes(32);
    class Binds extends CryptoProvider {
      async encrypt(plaintext, aad) {
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, nonce);
        cipher.setAAD(aad);
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return {
          algorithm: 'AES-256-GCM',
          ciphertext: ciphertext.toString('base64'),
          nonce: nonce.toString('base64'),
          tag: cipher.getAuthTag().toString('base64'),
        };
      }

      async decrypt(encrypted, aad) {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(encrypted.nonce, 'base64'));
        decipher.setAAD(aad);
        decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext, 'base64')), decipher.final()]);
      }
    }
    await assertBindsAad(new Binds());
  });

  it('hands the provider plain Uint8Arrays, not Buffers', async () => {
    const seen = [];
    class Records extends CryptoProvider {
      async encrypt(plaintext, aad) {
        seen.push(plaintext, aad);
        return { algorithm: 'AES-256-GCM', ciphertext: '' };
      }

      async decrypt() { throw new Error('records only'); }
    }
    try { await assertBindsAad(new Records()); } catch { /* the probe fails it; the arguments are the point */ }
    expect(seen).to.have.length(2);
    for (const bytes of seen) {
      expect(bytes).to.be.instanceOf(Uint8Array);
      expect(Buffer.isBuffer(bytes), 'a provider must accept any Uint8Array').to.equal(false);
    }
  });

  it('fails a provider that ignores the AAD', async () => {
    class Ignores extends CryptoProvider {
      async encrypt(plaintext) {
        return { algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64') };
      }

      async decrypt(encrypted) { return Buffer.from(encrypted.ciphertext, 'base64'); }
    }
    let error;
    try { await assertBindsAad(new Ignores()); } catch (e) { error = e; }
    expect(error, 'a non-binding provider must not pass').to.exist;
    expect(error.message).to.match(/does not bind the AAD/);
  });

  it('fails a provider that cannot open its own container, rather than passing it', async () => {
    // Without the positive control, a provider broken in every direction
    // refuses the second open and looks like one that binds.
    class Broken extends CryptoProvider {
      async encrypt() { return { algorithm: 'AES-256-GCM', ciphertext: 'x' }; }

      async decrypt() { throw new Error('nope'); }
    }
    let error;
    try { await assertBindsAad(new Broken()); } catch (e) { error = e; }
    expect(error).to.exist;
    expect(error.message).to.match(/does not round-trip/);
  });

  it('fails a provider that opens its container to different bytes', async () => {
    class Garbles extends CryptoProvider {
      async encrypt() { return { algorithm: 'AES-256-GCM', ciphertext: 'x' }; }

      async decrypt(encrypted, aad) {
        if (new TextDecoder().decode(aad) !== 'aad-one') throw new Error('wrong aad');
        return new TextEncoder().encode('something else');
      }
    }
    let error;
    try { await assertBindsAad(new Garbles()); } catch (e) { error = e; }
    expect(error).to.exist;
    expect(error.message).to.match(/does not round-trip its own container — the binding probe/);
  });

  it('names what a provider threw on its own container, even when it is not an Error', async () => {
    class ThrowsSymbol extends CryptoProvider {
      async encrypt() { return { algorithm: 'AES-256-GCM', ciphertext: 'x' }; }

      async decrypt() { throw Symbol('refused'); }
    }
    let error;
    try { await assertBindsAad(new ThrowsSymbol()); } catch (e) { error = e; }
    expect(error).to.exist;
    expect(error.message).to.match(/does not round-trip its own container \(a value that is not an Error was thrown \(symbol\)\)/);
  });

  it('fails a provider that opens its container to different bytes of the same length', async () => {
    class Flips extends CryptoProvider {
      async encrypt(plaintext) { return { algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64') }; }

      async decrypt(encrypted, aad) {
        if (new TextDecoder().decode(aad) !== 'aad-one') throw new Error('wrong aad');
        const bytes = new Uint8Array(Buffer.from(encrypted.ciphertext, 'base64'));
        bytes[0] ^= 1;
        return bytes;
      }
    }
    let error;
    try { await assertBindsAad(new Flips()); } catch (e) { error = e; }
    expect(error).to.exist;
    expect(error.message).to.match(/does not round-trip its own container — the binding probe/);
  });

  for (const [what, open] of [
    ['only a prefix of its bytes', (bytes) => bytes.subarray(0, 4)],
    ['a string instead of bytes', (bytes) => new TextDecoder().decode(bytes)],
  ]) {
    it(`fails a provider that opens its container to ${what}`, async () => {
      class Wrong extends CryptoProvider {
        async encrypt(plaintext) { return { algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64') }; }

        async decrypt(encrypted, aad) {
          if (new TextDecoder().decode(aad) !== 'aad-one') throw new Error('wrong aad');
          return open(new Uint8Array(Buffer.from(encrypted.ciphertext, 'base64')));
        }
      }
      let error;
      try { await assertBindsAad(new Wrong()); } catch (e) { error = e; }
      expect(error).to.exist;
      expect(error.message).to.match(/does not round-trip its own container — the binding probe/);
    });
  }

  it('refuses anything that is not a provider', async () => {
    let error;
    try { await assertBindsAad({ encrypt() {}, decrypt() {} }); } catch (e) { error = e; }
    expect(error).to.exist;
    expect(error.message).to.match(/requires a CryptoProvider/);
  });
});

import { assert, expect } from 'chai';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CryptoProvider, assertBindsAad } from '../../src/index.js';

/** @typedef {import('../../src/provider/types.js').EncryptedPayload} EncryptedPayload */

/**
 * `assertBindsAad` is how a provider written in another package or repository
 * proves it binds the AAD it is given. These tests are about the probe: it must
 * pass a provider that binds, and fail each way a provider can get it wrong.
 */
describe('assertBindsAad', () => {
  it('passes a provider that binds the AAD', async () => {
    const key = randomBytes(32);
    class Binds extends CryptoProvider {
      /**
       * @override
       * @param {Uint8Array<ArrayBuffer>} plaintext
       * @param {Uint8Array} [aad]
       */
      async encrypt(plaintext, aad) {
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, nonce);
        assert.exists(aad, 'the probe hands encrypt an AAD');
        cipher.setAAD(aad);
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return {
          algorithm: 'AES-256-GCM',
          ciphertext: ciphertext.toString('base64'),
          nonce: nonce.toString('base64'),
          tag: cipher.getAuthTag().toString('base64'),
        };
      }

      /**
       * @override
       * @param {EncryptedPayload} encrypted
       * @param {Uint8Array} [aad]
       * @returns {Promise<Uint8Array>}
       */
      async decrypt(encrypted, aad) {
        const { nonce, tag } = encrypted;
        if (nonce === undefined || tag === undefined) throw new Error('an AES-GCM container carries its nonce and tag');
        assert.exists(aad, 'the probe hands decrypt an AAD');
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64'));
        decipher.setAAD(aad);
        decipher.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext, 'base64')), decipher.final()]);
      }
    }
    await assertBindsAad(new Binds());
  });

  it('hands the provider plain Uint8Arrays, not Buffers', async () => {
    /** @type {(Uint8Array | undefined)[]} */
    const seen = [];
    class Records extends CryptoProvider {
      /**
       * @override
       * @param {Uint8Array<ArrayBuffer>} plaintext
       * @param {Uint8Array} [aad]
       */
      async encrypt(plaintext, aad) {
        seen.push(plaintext, aad);
        return { algorithm: 'AES-256-GCM', ciphertext: '' };
      }

      /**
       * @override
       * @returns {Promise<Uint8Array>}
       */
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
      /**
       * @override
       * @param {Uint8Array<ArrayBuffer>} plaintext
       */
      async encrypt(plaintext) {
        return { algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64') };
      }

      /**
       * @override
       * @param {EncryptedPayload} encrypted
       * @returns {Promise<Uint8Array>}
       */
      async decrypt(encrypted) { return Buffer.from(encrypted.ciphertext, 'base64'); }
    }
    let error;
    try { await assertBindsAad(new Ignores()); } catch (e) { error = e; }
    assert.instanceOf(error, Error, 'a non-binding provider must not pass');
    expect(error.message).to.match(/does not bind the AAD/);
  });

  it('fails a provider that cannot open its own container, rather than passing it', async () => {
    // Without the positive control, a provider broken in every direction
    // refuses the second open and looks like one that binds.
    class Broken extends CryptoProvider {
      /** @override */
      async encrypt() { return { algorithm: 'AES-256-GCM', ciphertext: 'x' }; }

      /**
       * @override
       * @returns {Promise<Uint8Array>}
       */
      async decrypt() { throw new Error('nope'); }
    }
    let error;
    try { await assertBindsAad(new Broken()); } catch (e) { error = e; }
    assert.instanceOf(error, Error);
    expect(error.message).to.match(/does not round-trip/);
  });

  it('fails a provider that opens its container to different bytes', async () => {
    class Garbles extends CryptoProvider {
      /** @override */
      async encrypt() { return { algorithm: 'AES-256-GCM', ciphertext: 'x' }; }

      /**
       * @override
       * @param {EncryptedPayload} encrypted
       * @param {Uint8Array} [aad]
       * @returns {Promise<Uint8Array>}
       */
      async decrypt(encrypted, aad) {
        if (new TextDecoder().decode(aad) !== 'aad-one') throw new Error('wrong aad');
        return new TextEncoder().encode('something else');
      }
    }
    let error;
    try { await assertBindsAad(new Garbles()); } catch (e) { error = e; }
    assert.instanceOf(error, Error);
    expect(error.message).to.match(/does not round-trip its own container — the binding probe/);
  });

  it('names what a provider threw on its own container, even when it is not an Error', async () => {
    class ThrowsSymbol extends CryptoProvider {
      /** @override */
      async encrypt() { return { algorithm: 'AES-256-GCM', ciphertext: 'x' }; }

      /**
       * @override
       * @returns {Promise<Uint8Array>}
       */
      async decrypt() { throw Symbol('refused'); }
    }
    let error;
    try { await assertBindsAad(new ThrowsSymbol()); } catch (e) { error = e; }
    assert.instanceOf(error, Error);
    expect(error.message).to.match(/does not round-trip its own container \(a value that is not an Error was thrown \(symbol\)\)/);
  });

  it('fails a provider that opens its container to different bytes of the same length', async () => {
    class Flips extends CryptoProvider {
      /**
       * @override
       * @param {Uint8Array<ArrayBuffer>} plaintext
       */
      async encrypt(plaintext) { return { algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64') }; }

      /**
       * @override
       * @param {EncryptedPayload} encrypted
       * @param {Uint8Array} [aad]
       * @returns {Promise<Uint8Array>}
       */
      async decrypt(encrypted, aad) {
        if (new TextDecoder().decode(aad) !== 'aad-one') throw new Error('wrong aad');
        const bytes = new Uint8Array(Buffer.from(encrypted.ciphertext, 'base64'));
        const first = bytes[0];
        assert.isDefined(first);
        bytes[0] = first ^ 1;
        return bytes;
      }
    }
    let error;
    try { await assertBindsAad(new Flips()); } catch (e) { error = e; }
    assert.instanceOf(error, Error);
    expect(error.message).to.match(/does not round-trip its own container — the binding probe/);
  });

  /** @type {[string, (bytes: Uint8Array) => unknown][]} */
  const wrongOpens = [
    ['only a prefix of its bytes', (bytes) => bytes.subarray(0, 4)],
    ['a string instead of bytes', (bytes) => new TextDecoder().decode(bytes)],
  ];
  for (const [what, open] of wrongOpens) {
    it(`fails a provider that opens its container to ${what}`, async () => {
      class Wrong extends CryptoProvider {
        /**
         * @override
         * @param {Uint8Array<ArrayBuffer>} plaintext
         */
        async encrypt(plaintext) { return { algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64') }; }

        /**
         * @override
         * @param {EncryptedPayload} encrypted
         * @param {Uint8Array} [aad]
         * @returns {Promise<Uint8Array>}
         */
        async decrypt(encrypted, aad) {
          if (new TextDecoder().decode(aad) !== 'aad-one') throw new Error('wrong aad');
          // @ts-expect-error a provider in plain JavaScript can open its container to something other than bytes
          return open(new Uint8Array(Buffer.from(encrypted.ciphertext, 'base64')));
        }
      }
      let error;
      try { await assertBindsAad(new Wrong()); } catch (e) { error = e; }
      assert.instanceOf(error, Error);
      expect(error.message).to.match(/does not round-trip its own container — the binding probe/);
    });
  }

  it('refuses anything that is not a provider', async () => {
    let error;
    // @ts-expect-error a caller in plain JavaScript can pass an object that is not a provider
    try { await assertBindsAad({ encrypt() {}, decrypt() {} }); } catch (e) { error = e; }
    assert.instanceOf(error, Error);
    expect(error.message).to.match(/requires a CryptoProvider/);
  });
});

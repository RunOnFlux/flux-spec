import { assert, expect } from 'chai';
import { TransportEnvelope } from '../../src/transport/TransportEnvelope.js';
import { TRANSPORT_ALGORITHM } from '../../src/transport/constants.js';

/** @typedef {ConstructorParameters<typeof TransportEnvelope>[0]} EnvelopeFields */

// Export/submission leg — carries an explicit nonce.
/** @returns {EnvelopeFields} */
function makeValid() {
  return {
    algorithm: TRANSPORT_ALGORITHM,
    encapsulatedKey: new Uint8Array(32).fill(0x11),
    nonce: new Uint8Array(12).fill(0x33),
    ciphertext: new Uint8Array(48).fill(0x22), // ct + 16 GCM tag
  };
}

// Seal/view leg — HPKE manages its own nonce, so there is none on the wire.
function makeViewValid() {
  const v = makeValid();
  delete v.nonce;
  return v;
}

describe('TransportEnvelope', () => {
  describe('construction', () => {
    it('accepts a valid export envelope (with nonce)', () => {
      const env = new TransportEnvelope(makeValid());
      expect(env.algorithm).to.equal(TRANSPORT_ALGORITHM);
      expect(env.encapsulatedKey.length).to.equal(32);
      expect(env.nonce?.length).to.equal(12);
      expect(env.ciphertext.length).to.equal(48);
    });

    it('accepts a view envelope (no nonce)', () => {
      const env = new TransportEnvelope(makeViewValid());
      expect(env.nonce).to.equal(null);
      expect(env.ciphertext.length).to.equal(48);
    });

    it('rejects an unknown algorithm', () => {
      const v = makeValid();
      v.algorithm = 'AES-256-CBC';
      expect(() => new TransportEnvelope(v)).to.throw(/unknown algorithm/);
    });

    it('rejects a non-Uint8Array encapsulatedKey', () => {
      const v = makeValid();
      // @ts-expect-error a caller in plain JavaScript can pass a key that is not bytes
      v.encapsulatedKey = 'not bytes';
      expect(() => new TransportEnvelope(v)).to.throw(/encapsulatedKey must be a Uint8Array/);
    });

    it('rejects an encapsulatedKey with wrong length', () => {
      const v = makeValid();
      v.encapsulatedKey = new Uint8Array(31);
      expect(() => new TransportEnvelope(v)).to.throw(/encapsulatedKey must be 32 bytes/);
    });

    it('rejects a non-Uint8Array nonce', () => {
      const v = makeValid();
      // @ts-expect-error a caller in plain JavaScript can pass a nonce that is not bytes
      v.nonce = 'not bytes';
      expect(() => new TransportEnvelope(v)).to.throw(/nonce must be a Uint8Array/);
    });

    it('rejects a nonce with wrong length', () => {
      const v = makeValid();
      v.nonce = new Uint8Array(11);
      expect(() => new TransportEnvelope(v)).to.throw(/nonce must be 12 bytes/);
    });

    it('rejects a ciphertext shorter than the GCM tag', () => {
      const v = makeValid();
      v.ciphertext = new Uint8Array(15);
      expect(() => new TransportEnvelope(v)).to.throw(/at least 16 bytes/);
    });
  });

  describe('serialisation roundtrip', () => {
    it('toJSON produces base64 strings for binary fields (export leg)', () => {
      const env = new TransportEnvelope(makeValid());
      const j = env.toJSON();
      expect(j.algorithm).to.equal(TRANSPORT_ALGORITHM);
      expect(typeof j.encapsulatedKey).to.equal('string');
      expect(typeof j.nonce).to.equal('string');
      expect(typeof j.ciphertext).to.equal('string');
      expect(j.encapsulatedKey).to.match(/^[A-Za-z0-9+/=]+$/);
    });

    it('toJSON omits nonce for a view envelope', () => {
      const env = new TransportEnvelope(makeViewValid());
      expect(env.toJSON()).to.not.have.property('nonce');
    });

    it('fromJSON(toJSON(env)) is byte-equal to env (export leg)', () => {
      const orig = new TransportEnvelope(makeValid());
      const roundtripped = TransportEnvelope.fromJSON(orig.toJSON());
      expect(roundtripped.algorithm).to.equal(orig.algorithm);
      expect([...roundtripped.encapsulatedKey]).to.deep.equal([...orig.encapsulatedKey]);
      assert.instanceOf(orig.nonce, Uint8Array, 'the export leg carries a nonce');
      expect(roundtripped.nonce).to.deep.equal(orig.nonce);
      expect([...roundtripped.ciphertext]).to.deep.equal([...orig.ciphertext]);
    });

    it('fromJSON(toJSON(env)) keeps the absent nonce as null (view leg)', () => {
      const orig = new TransportEnvelope(makeViewValid());
      const roundtripped = TransportEnvelope.fromJSON(orig.toJSON());
      expect(roundtripped.nonce).to.equal(null);
    });

    it('fromJSON rejects a non-object input', () => {
      // @ts-expect-error a caller in plain JavaScript can pass null
      expect(() => TransportEnvelope.fromJSON(null)).to.throw(/must be an object/);
      // @ts-expect-error a caller in plain JavaScript can pass a string
      expect(() => TransportEnvelope.fromJSON('x')).to.throw(/must be an object/);
    });

    it('fromJSON rejects a missing required field', () => {
      // @ts-expect-error a caller in plain JavaScript can leave out the ciphertext
      expect(() => TransportEnvelope.fromJSON({
        algorithm: TRANSPORT_ALGORITHM,
        encapsulatedKey: 'AAAA',
      })).to.throw(/must be a base64 string/);
    });

    it('fromJSON rejects a non-string nonce', () => {
      expect(() => TransportEnvelope.fromJSON({
        algorithm: TRANSPORT_ALGORITHM,
        encapsulatedKey: 'AAAA',
        ciphertext: 'AAAA',
        // @ts-expect-error a caller in plain JavaScript can pass a nonce that is not a string
        nonce: 123,
      })).to.throw(/nonce.*base64 string/);
    });
  });
});

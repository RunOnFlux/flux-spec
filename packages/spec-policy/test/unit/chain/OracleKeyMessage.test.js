import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  parse,
  encode,
  isRole,
  roleFromName,
  ROLE,
  ROLE_NAME,
  ORACLE_KEY_MESSAGE_VERSION_BYTE,
  ORACLE_KEY_MESSAGE_LENGTH,
  COMPRESSED_PUBKEY_LENGTH,
} from '../../../src/chain/OracleKeyMessage.js';

// A valid-looking compressed secp256k1 pubkey. The leading byte must
// be 0x02 or 0x03; the X coordinate bytes are arbitrary here —
// consensus cares about the signer matching this pubkey, not about
// whether the pubkey corresponds to a valid curve point (that's
// verified implicitly when a message signed by it shows up).
function makePubkey(prefix = 0x02, fill = 0xaa) {
  const pk = new Uint8Array(COMPRESSED_PUBKEY_LENGTH).fill(fill);
  pk[0] = prefix;
  return pk;
}

describe('OracleKeyMessage', () => {
  describe('constants', () => {
    it('has ORACLE_KEY_MESSAGE_VERSION_BYTE = 0x05', () => {
      expect(ORACLE_KEY_MESSAGE_VERSION_BYTE).to.equal(0x05);
    });

    it('has ORACLE_KEY_MESSAGE_LENGTH = 35', () => {
      // Fixed layout: 1 version + 1 role + 33 compressed pubkey.
      expect(ORACLE_KEY_MESSAGE_LENGTH).to.equal(35);
    });

    it('has COMPRESSED_PUBKEY_LENGTH = 33', () => {
      // 1 prefix byte + 32-byte X coordinate.
      expect(COMPRESSED_PUBKEY_LENGTH).to.equal(33);
    });

    it('names two roles, the oracle and the availability monitor, by distinct bytes', () => {
      expect(ROLE.ORACLE).to.equal(0x01);
      expect(ROLE.AVAILABILITY).to.equal(0x02);
      expect(ROLE_NAME[ROLE.ORACLE]).to.equal('oracle');
      expect(ROLE_NAME[ROLE.AVAILABILITY]).to.equal('availability');
      expect(roleFromName('oracle')).to.equal(ROLE.ORACLE);
      expect(roleFromName('availability')).to.equal(ROLE.AVAILABILITY);
      expect(() => roleFromName('publisher')).to.throw(TypeError, /no role is named/);
      expect(isRole(0x00)).to.equal(false);
      expect(isRole(0x03)).to.equal(false);
    });
  });

  describe('encode', () => {
    it('emits version byte + role + 33-byte pubkey', () => {
      const pubkey = makePubkey(0x02, 0xaa);
      const bytes = encode({ role: ROLE.ORACLE, pubkey });
      expect(bytes.length).to.equal(35);
      expect(bytes[0]).to.equal(0x05);
      expect(bytes[1]).to.equal(ROLE.ORACLE);
      expect(bytes[2]).to.equal(0x02); // pubkey prefix preserved
      expect(bytes[34]).to.equal(0xaa); // last byte of X coord
    });

    it('carries the availability role', () => {
      const bytes = encode({ role: ROLE.AVAILABILITY, pubkey: makePubkey(0x03) });
      expect(bytes[1]).to.equal(ROLE.AVAILABILITY);
      expect(bytes[2]).to.equal(0x03);
    });

    it('rejects a role byte that names no role', () => {
      expect(() => encode({ role: 0x00, pubkey: makePubkey() })).to.throw(/role must be a value of ROLE/);
      // @ts-expect-error a caller in plain JavaScript can omit the role
      expect(() => encode({ pubkey: makePubkey() })).to.throw(/role must be a value of ROLE/);
    });

    it('rejects pubkey of wrong length', () => {
      expect(() => encode({ role: ROLE.ORACLE, pubkey: new Uint8Array(32).fill(0x02) })).to.throw(/must be 33 bytes/);
      expect(() => encode({ role: ROLE.ORACLE, pubkey: new Uint8Array(65).fill(0x04) })).to.throw(/must be 33 bytes/);
    });

    it('rejects pubkey with invalid prefix (0x04 = uncompressed)', () => {
      const pk = makePubkey(0x04);
      expect(() => encode({ role: ROLE.ORACLE, pubkey: pk })).to.throw(/prefix must be 0x02 or 0x03/);
    });

    it('rejects non-Uint8Array pubkey', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array pubkey
      expect(() => encode({ role: ROLE.ORACLE, pubkey: 'not bytes' })).to.throw(TypeError);
    });
  });

  describe('parse', () => {
    it('round-trips an oracle key with a 0x02-prefixed pubkey', () => {
      const pubkey = makePubkey(0x02, 0xbb);
      const parsed = parse(encode({ role: ROLE.ORACLE, pubkey }));
      expect(parsed.role).to.equal(ROLE.ORACLE);
      expect(parsed.pubkey).to.deep.equal(pubkey);
      expect(parsed.bytesConsumed).to.equal(35);
    });

    it('round-trips an availability key with a 0x03-prefixed pubkey', () => {
      const pubkey = makePubkey(0x03, 0xcc);
      const parsed = parse(encode({ role: ROLE.AVAILABILITY, pubkey }));
      expect(parsed.role).to.equal(ROLE.AVAILABILITY);
      expect(parsed.pubkey).to.deep.equal(pubkey);
    });

    it('returns a pubkey that does not share backing memory with input', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey(0x02, 0x11) });
      const parsed = parse(bytes);
      bytes[3] = 0xff;
      expect(parsed.pubkey[1]).to.equal(0x11);
    });

    it('rejects wrong version byte', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey() });
      bytes[0] = 0x04;
      expect(() => parse(bytes)).to.throw(ValidationError, /version byte/);
    });

    it('rejects payload length != 35', () => {
      expect(() => parse(new Uint8Array(34).fill(0x05))).to.throw(ValidationError, /exactly 35 bytes/);
      expect(() => parse(new Uint8Array(36).fill(0x05))).to.throw(ValidationError, /exactly 35 bytes/);
    });

    it('rejects a role byte that names no role', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey() });
      bytes[1] = 0x07;
      expect(() => parse(bytes)).to.throw(ValidationError, /role must be one of/);
    });

    it('rejects invalid pubkey prefix', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey() });
      bytes[2] = 0x04;
      expect(() => parse(bytes)).to.throw(ValidationError, /prefix must be 0x02 or 0x03/);
    });

    it('rejects non-Uint8Array input', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse([0x05])).to.throw(TypeError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse('05')).to.throw(TypeError);
    });
  });

  describe('error class and codes', () => {
    /**
     * @param {() => unknown} fn
     * @returns {import('@runonflux/flux-spec').ErrorEntry}
     */
    function entry(fn) {
      try {
        fn();
      } catch (err) {
        expect(err).to.be.instanceOf(ValidationError);
        if (!(err instanceof ValidationError)) throw err;
        expect(err.errors).to.have.length(1);
        const [only] = err.errors;
        if (only === undefined) throw new Error('expected one entry');
        return only;
      }
      throw new Error('expected a ValidationError');
    }

    it('codes a wrong length as PAYLOAD_LENGTH_MISMATCH with both lengths in meta', () => {
      const e = entry(() => parse(new Uint8Array(10).fill(0x05)));
      expect(e.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(e.meta).to.deep.equal({ expected: 35, actual: 10 });
    });

    it('codes a wrong version byte as VERSION_MISMATCH', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey() });
      bytes[0] = 0x09;
      const e = entry(() => parse(bytes));
      expect(e.code).to.equal(CODES.VERSION_MISMATCH);
      expect(e.meta).to.deep.equal({ expected: 0x05, actual: 0x09 });
    });

    it('locates a bad role at role', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey() });
      bytes[1] = 0x00;
      const e = entry(() => parse(bytes));
      expect(e.code).to.equal(CODES.INVALID_VALUE);
      expect(e.path).to.deep.equal(['role']);
      expect(e.value).to.equal(0x00);
    });

    it('locates a bad pubkey prefix at pubkey[0]', () => {
      const bytes = encode({ role: ROLE.ORACLE, pubkey: makePubkey() });
      bytes[2] = 0x05;
      const e = entry(() => parse(bytes));
      expect(e.code).to.equal(CODES.INVALID_VALUE);
      expect(e.path).to.deep.equal(['pubkey', 0]);
      expect(e.value).to.equal(0x05);
    });

    it('leaves encode failures bare — they are our tooling misbehaving', () => {
      let err;
      try { encode({ role: ROLE.ORACLE, pubkey: makePubkey(0x04) }); } catch (e) { err = e; }
      expect(err).to.be.instanceOf(Error);
      expect(err).to.not.be.instanceOf(ValidationError);
    });
  });
});

import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  parse,
  encode,
  voidWindow,
  voidsPayment,
  UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE,
  UNCLAIMED_PAYMENT_MESSAGE_LENGTH,
  APP_MESSAGE_HASH_LENGTH,
  VOID_WINDOW_OPENS_AFTER_BLOCKS,
  VOID_WINDOW_LENGTH_BLOCKS,
  PAYMENT_FINAL_AFTER_BLOCKS,
} from '../../../src/chain/UnclaimedPaymentMessage.js';

const HASH_HEX = 'ab'.repeat(16) + 'cd'.repeat(16);
function hashBytes(fill = 0xab) {
  return new Uint8Array(APP_MESSAGE_HASH_LENGTH).fill(fill);
}

describe('UnclaimedPaymentMessage', () => {
  describe('constants', () => {
    it('is version byte 0x06, 33 bytes: the version and a 32-byte app message hash', () => {
      expect(UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE).to.equal(0x06);
      expect(APP_MESSAGE_HASH_LENGTH).to.equal(32);
      expect(UNCLAIMED_PAYMENT_MESSAGE_LENGTH).to.equal(33);
    });

    it('opens a payment\'s void window 120 blocks after it, for 2,880 blocks; the message is final at 3,000', () => {
      expect(VOID_WINDOW_OPENS_AFTER_BLOCKS).to.equal(120);
      expect(VOID_WINDOW_LENGTH_BLOCKS).to.equal(2880);
      expect(PAYMENT_FINAL_AFTER_BLOCKS).to.equal(3000);
    });
  });

  describe('encode', () => {
    it('emits the version byte and the hash, from bytes', () => {
      const bytes = encode({ hash: hashBytes(0xab) });
      expect(bytes.length).to.equal(33);
      expect(bytes[0]).to.equal(0x06);
      expect(bytes[1]).to.equal(0xab);
      expect(bytes[32]).to.equal(0xab);
    });

    it('emits the same from the hash as hex, whatever its case', () => {
      expect(encode({ hash: HASH_HEX })).to.deep.equal(encode({ hash: HASH_HEX.toUpperCase() }));
      expect(encode({ hash: HASH_HEX })[1]).to.equal(0xab);
      expect(encode({ hash: HASH_HEX })[32]).to.equal(0xcd);
    });

    it('rejects a hash of the wrong length, as bytes or hex', () => {
      expect(() => encode({ hash: new Uint8Array(31) })).to.throw(/must be 32 bytes/);
      expect(() => encode({ hash: 'ab'.repeat(31) })).to.throw(/64 hex characters/);
      expect(() => encode({ hash: 'zz'.repeat(32) })).to.throw(/64 hex characters/);
    });

    it('rejects a hash that is neither bytes nor hex', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a hash that is neither bytes nor hex
      expect(() => encode({ hash: 42 })).to.throw(TypeError);
      // @ts-expect-error a caller in plain JavaScript can omit the hash
      expect(() => encode({})).to.throw(TypeError);
    });
  });

  describe('parse', () => {
    it('round-trips the hash as bytes and as hex', () => {
      const parsed = parse(encode({ hash: HASH_HEX }));
      expect(parsed.hashHex).to.equal(HASH_HEX);
      expect(parsed.hash).to.deep.equal(encode({ hash: HASH_HEX }).slice(1));
      expect(parsed.bytesConsumed).to.equal(33);
    });

    it('returns a hash that does not share backing memory with input', () => {
      const bytes = encode({ hash: hashBytes(0x11) });
      const parsed = parse(bytes);
      bytes[1] = 0xff;
      expect(parsed.hash[0]).to.equal(0x11);
    });

    it('rejects wrong version byte', () => {
      const bytes = encode({ hash: hashBytes() });
      bytes[0] = 0x05;
      expect(() => parse(bytes)).to.throw(ValidationError, /version byte/);
    });

    it('rejects payload length != 33', () => {
      expect(() => parse(new Uint8Array(32).fill(0x06))).to.throw(ValidationError, /exactly 33 bytes/);
      expect(() => parse(new Uint8Array(34).fill(0x06))).to.throw(ValidationError, /exactly 33 bytes/);
    });

    it('rejects non-Uint8Array input', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse([0x06])).to.throw(TypeError);
    });

    it('codes a wrong length as PAYLOAD_LENGTH_MISMATCH and a wrong version as VERSION_MISMATCH', () => {
      /**
       * @param {() => unknown} fn
       * @returns {import('@runonflux/flux-spec').ErrorEntry}
       */
      const entry = (fn) => {
        try {
          fn();
        } catch (err) {
          expect(err).to.be.instanceOf(ValidationError);
          if (!(err instanceof ValidationError)) throw err;
          const [only] = err.errors;
          if (only === undefined) throw new Error('expected one entry');
          return only;
        }
        throw new Error('expected a ValidationError');
      };
      expect(entry(() => parse(new Uint8Array(3).fill(0x06))).code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      const bytes = encode({ hash: hashBytes() });
      bytes[0] = 0x09;
      const e = entry(() => parse(bytes));
      expect(e.code).to.equal(CODES.VERSION_MISMATCH);
      expect(e.meta).to.deep.equal({ expected: 0x06, actual: 0x09 });
    });
  });

  describe('the void window', () => {
    it('runs from the payment plus 120 blocks, inclusive, to the payment plus 3,000, exclusive', () => {
      expect(voidWindow(10_000)).to.deep.equal({ from: 10_120, to: 13_000 });
      expect(voidsPayment(10_119, 10_000), 'a block before it opens').to.equal(false);
      expect(voidsPayment(10_120, 10_000), 'the block it opens').to.equal(true);
      expect(voidsPayment(12_999, 10_000), 'the last block inside').to.equal(true);
      expect(voidsPayment(13_000, 10_000), 'the block the message is final').to.equal(false);
    });

    it('never reaches a payment mined after the void', () => {
      expect(voidsPayment(10_000, 10_000)).to.equal(false);
      expect(voidsPayment(9_000, 10_000)).to.equal(false);
    });

    it('rejects a height that is no height', () => {
      expect(() => voidWindow(-1)).to.throw(TypeError);
      expect(() => voidWindow(1.5)).to.throw(TypeError);
      expect(() => voidsPayment(-1, 10)).to.throw(TypeError);
    });
  });
});

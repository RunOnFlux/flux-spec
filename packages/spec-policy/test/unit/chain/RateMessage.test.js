import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  parse,
  encode,
  convertUsdCentsToSats,
  convertMicrodollarsToSats,
  convertSatsToMicrodollars,
  RATE_MESSAGE_VERSION_BYTE,
  RATE_MESSAGE_LENGTH,
} from '../../../src/chain/RateMessage.js';

describe('RateMessage', () => {
  describe('constants', () => {
    it('has RATE_MESSAGE_VERSION_BYTE = 0x03', () => {
      // Dispatch byte for the rate-oracle payload. Pinned — changing
      // this is a wire-format break requiring coordinated FluxOS
      // release.
      expect(RATE_MESSAGE_VERSION_BYTE).to.equal(0x03);
    });

    it('has RATE_MESSAGE_LENGTH = 9', () => {
      // Fixed layout: 1 version + 4 timestamp + 4 rate = 9 bytes.
      expect(RATE_MESSAGE_LENGTH).to.equal(9);
    });
  });

  describe('encode', () => {
    it('emits the version byte + big-endian timestamp + big-endian rate', () => {
      // timestamp 0x12345678, rate 577 (= $0.0577 per FLUX).
      const bytes = encode({ timestamp: 0x12345678, fluxUsdPriceE4: 577 });
      expect(Array.from(bytes)).to.deep.equal([
        0x03,                   // version
        0x12, 0x34, 0x56, 0x78, // timestamp (big-endian)
        0x00, 0x00, 0x02, 0x41, // 577 = 0x0241 (big-endian)
      ]);
    });

    it('accepts timestamp = 0', () => {
      const bytes = encode({ timestamp: 0, fluxUsdPriceE4: 577 });
      expect(bytes[0]).to.equal(0x03);
      expect(bytes[1]).to.equal(0);
      expect(bytes[2]).to.equal(0);
      expect(bytes[3]).to.equal(0);
      expect(bytes[4]).to.equal(0);
    });

    it('accepts fluxUsdPriceE4 = 0 (defensive — oracle should never publish this)', () => {
      // Zero-rate encodes fine on the wire; PricingEngine treats the
      // resolved zero as "no rate available" and falls back to the
      // FLUX floor.
      const bytes = encode({ timestamp: 1234567890, fluxUsdPriceE4: 0 });
      expect(bytes.length).to.equal(9);
    });

    it('accepts max uint32 for both fields', () => {
      const bytes = encode({ timestamp: 0xffffffff, fluxUsdPriceE4: 0xffffffff });
      expect(bytes.length).to.equal(9);
      expect(bytes[1]).to.equal(0xff);
      expect(bytes[4]).to.equal(0xff);
      expect(bytes[5]).to.equal(0xff);
      expect(bytes[8]).to.equal(0xff);
    });

    it('rejects negative timestamp', () => {
      expect(() => encode({ timestamp: -1, fluxUsdPriceE4: 577 })).to.throw(
        TypeError,
        /timestamp must be a uint32/,
      );
    });

    it('rejects non-integer timestamp', () => {
      expect(() => encode({ timestamp: 1.5, fluxUsdPriceE4: 577 })).to.throw(
        TypeError,
        /timestamp must be a uint32/,
      );
    });

    it('rejects timestamp above uint32', () => {
      expect(() => encode({ timestamp: 0xffffffff + 1, fluxUsdPriceE4: 577 })).to.throw(
        TypeError,
        /timestamp must be a uint32/,
      );
    });

    it('rejects negative fluxUsdPriceE4', () => {
      expect(() => encode({ timestamp: 1234, fluxUsdPriceE4: -1 })).to.throw(
        TypeError,
        /fluxUsdPriceE4 must be a uint32/,
      );
    });
  });

  describe('parse', () => {
    it('round-trips a realistic rate', () => {
      // $0.0577 per FLUX, published at some timestamp.
      const original = { timestamp: 1744567890, fluxUsdPriceE4: 577 };
      const parsed = parse(encode(original));
      expect(parsed.timestamp).to.equal(original.timestamp);
      expect(parsed.fluxUsdPriceE4).to.equal(original.fluxUsdPriceE4);
      expect(parsed.bytesConsumed).to.equal(9);
    });

    it('round-trips max uint32 values', () => {
      const original = { timestamp: 0xffffffff, fluxUsdPriceE4: 0xffffffff };
      const parsed = parse(encode(original));
      expect(parsed.timestamp).to.equal(0xffffffff);
      expect(parsed.fluxUsdPriceE4).to.equal(0xffffffff);
    });

    it('rejects wrong version byte', () => {
      const bytes = new Uint8Array([0x02, 0, 0, 0, 0, 0, 0, 0, 1]); // version 0x02 = PriceMessage
      expect(() => parse(bytes)).to.throw(
        Error,
        /expected version byte 0x03, got 0x02/,
      );
    });

    it('rejects payload shorter than 9 bytes', () => {
      const bytes = new Uint8Array([0x03, 0, 0, 0, 0, 0, 0, 1]); // 8 bytes
      expect(() => parse(bytes)).to.throw(
        Error,
        /expected exactly 9 bytes, got 8/,
      );
    });

    it('rejects payload longer than 9 bytes', () => {
      const bytes = new Uint8Array([0x03, 0, 0, 0, 0, 0, 0, 0, 1, 99]); // 10 bytes
      expect(() => parse(bytes)).to.throw(
        Error,
        /expected exactly 9 bytes, got 10/,
      );
    });

    it('rejects non-Uint8Array input', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse([0x03, 0, 0, 0, 0, 0, 0, 0, 1])).to.throw(
        TypeError,
        /requires a Uint8Array/,
      );
    });
  });

  describe('convertUsdCentsToSats', () => {
    it('converts $0.99 at $0.0577/FLUX to ~17.16 FLUX in satoshis', () => {
      // $0.99 USD ÷ $0.0577/FLUX = 17.1577 FLUX = 1,715,771,231 sats.
      // fluxUsdPriceE4 = 577 (i.e., price × 10000).
      expect(convertUsdCentsToSats(99, 577)).to.equal(1715771231);
    });

    it('returns 0 when the oracle rate is 0 (no rate published yet)', () => {
      expect(convertUsdCentsToSats(99, 0)).to.equal(0);
    });

    it('returns 0 when usdCents is 0', () => {
      expect(convertUsdCentsToSats(0, 577)).to.equal(0);
    });

    it('rounds to the nearest satoshi', () => {
      // 1 cent ÷ 577 E4-price = 10^10 / 577 = 17331022.5303..., rounds to 17331023.
      expect(convertUsdCentsToSats(1, 577)).to.equal(17331023);
    });

    it('rejects negative usdCents', () => {
      expect(() => convertUsdCentsToSats(-1, 577)).to.throw(
        TypeError,
        /usdCents must be a non-negative/,
      );
    });

    it('rejects negative fluxUsdPriceE4', () => {
      expect(() => convertUsdCentsToSats(99, -1)).to.throw(
        TypeError,
        /fluxUsdPriceE4 must be a non-negative/,
      );
    });
  });

  describe('convertSatsToMicrodollars', () => {
    it('values FLUX at the oracle rate', () => {
      // 2.6 FLUX at $0.0577 is $0.15002
      expect(convertSatsToMicrodollars(260_000_000, 577)).to.equal(150020);
    });

    it('inverts convertMicrodollarsToSats to within a microdollar', () => {
      const sats = convertMicrodollarsToSats(150000, 577);
      expect(Math.abs(convertSatsToMicrodollars(sats, 577) - 150000)).to.be.at.most(1);
    });

    it('refuses what is not a whole non-negative amount', () => {
      expect(() => convertSatsToMicrodollars(1.5, 577)).to.throw(TypeError);
      expect(() => convertSatsToMicrodollars(-1, 577)).to.throw(TypeError);
      expect(() => convertSatsToMicrodollars(1, NaN)).to.throw(TypeError);
    });
  });

  describe('convertMicrodollarsToSats', () => {
    it('converts $0.15 (150000 microdollars) at $0.0577/FLUX', () => {
      // 150000 × 10^6 / 577 = 259,965,337.9 → 259,965,338
      expect(convertMicrodollarsToSats(150000, 577)).to.equal(259965338);
    });

    it('converts $0.99 (990000 microdollars) at $0.0577/FLUX', () => {
      // 990000 × 10^6 / 577 = 1,715,771,231.4 → 1,715,771,231
      expect(convertMicrodollarsToSats(990000, 577)).to.equal(1715771231);
    });

    it('returns 0 when the oracle rate is 0', () => {
      expect(convertMicrodollarsToSats(150000, 0)).to.equal(0);
    });

    it('returns 0 when microdollars is 0', () => {
      expect(convertMicrodollarsToSats(0, 577)).to.equal(0);
    });

    it('rounds to the nearest satoshi', () => {
      // 1 microdollar × 10^6 / 577 = 1733.1… → 1733
      expect(convertMicrodollarsToSats(1, 577)).to.equal(1733);
    });

    it('rejects negative microdollars', () => {
      expect(() => convertMicrodollarsToSats(-1, 577)).to.throw(
        TypeError,
        /microdollars must be a non-negative/,
      );
    });

    it('rejects negative fluxUsdPriceE4', () => {
      expect(() => convertMicrodollarsToSats(150000, -1)).to.throw(
        TypeError,
        /fluxUsdPriceE4 must be a non-negative/,
      );
    });

    it('rejects non-finite microdollars', () => {
      expect(() => convertMicrodollarsToSats(Infinity, 577)).to.throw(TypeError);
      expect(() => convertMicrodollarsToSats(NaN, 577)).to.throw(TypeError);
    });
  });

  // A RateMessage arrives from the oracle over the chain, so parse verdicts are
  // ValidationErrors. encode and the oracle conversion helpers are handed their
  // numbers by our own code, so their failures stay bare.
  describe('error class and codes', () => {
    /**
     * @param {Uint8Array} bytes
     * @returns {import('@runonflux/flux-spec').ErrorEntry}
     */
    function entryOf(bytes) {
      try {
        parse(bytes);
      } catch (err) {
        expect(err, `expected a ValidationError, got ${err}`).to.be.instanceOf(ValidationError);
        if (!(err instanceof ValidationError)) throw err;
        expect(err.errors).to.have.lengthOf(1);
        const [only] = err.errors;
        if (only === undefined) throw new Error('expected one entry');
        return only;
      }
      throw new Error('expected parse to throw, but it returned');
    }

    it('codes a wrong length as PAYLOAD_LENGTH_MISMATCH with both lengths in meta', () => {
      const entry = entryOf(new Uint8Array([0x03, 0, 0, 0, 0, 0, 0, 1]));
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.meta).to.deep.equal({ expected: 9, actual: 8 });
    });

    it('codes a wrong version byte as VERSION_MISMATCH', () => {
      const entry = entryOf(new Uint8Array([0x02, 0, 0, 0, 0, 0, 0, 0, 1]));
      expect(entry.code).to.equal(CODES.VERSION_MISMATCH);
      expect(entry.meta).to.deep.equal({ expected: 0x03, actual: 0x02 });
    });

    it('leaves encode and the conversion helpers bare', () => {
      expect(() => encode({ timestamp: -1, fluxUsdPriceE4: 577 })).to.not.throw(ValidationError);
      expect(() => convertUsdCentsToSats(-1, 577)).to.not.throw(ValidationError);
      expect(() => convertMicrodollarsToSats(-1, 577)).to.not.throw(ValidationError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse([0x03])).to.not.throw(ValidationError);
    });
  });
});

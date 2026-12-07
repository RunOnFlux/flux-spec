import { assert, expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import { dispatch, LEGACY_PRICE_MESSAGE_FIRST_BYTE } from '../../../src/chain/messageDispatch.js';
import { encode as encodePrice, PRICE_MESSAGE_VERSION_BYTE } from '../../../src/chain/PriceMessage.js';
import { encode as encodeRate, RATE_MESSAGE_VERSION_BYTE } from '../../../src/chain/RateMessage.js';
import { encode as encodePriceModifier, PRICE_MODIFIER_VERSION_BYTE } from '../../../src/chain/PriceModifierMessage.js';
import { encode as encodeOracleKey, ORACLE_KEY_MESSAGE_VERSION_BYTE, ROLE } from '../../../src/chain/OracleKeyMessage.js';
import { encode as encodeUnclaimedPayment, UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE } from '../../../src/chain/UnclaimedPaymentMessage.js';
import {
  encodeDefinition,
  POLICY_GROUP_VERSION_BYTE,
  GROUP_ACTION,
} from '../../../src/chain/PolicyGroupMessage.js';

describe('messageDispatch', () => {
  it('routes PriceMessage version byte (0x02) to the price parser', () => {
    const bytes = encodePrice({ cpuRate: 3 });
    const result = dispatch(bytes);
    expect(result.kind).to.equal('price');
    assert(result.kind === 'price');
    expect(result.firstByte).to.equal(PRICE_MESSAGE_VERSION_BYTE);
    expect(result.message.fields).to.deep.equal({ cpuRate: 3 });
  });

  it('routes RateMessage version byte (0x03) to the rate parser', () => {
    const bytes = encodeRate({ timestamp: 1234567890, fluxUsdPriceE4: 577 });
    const result = dispatch(bytes);
    expect(result.kind).to.equal('rate');
    assert(result.kind === 'rate');
    expect(result.firstByte).to.equal(RATE_MESSAGE_VERSION_BYTE);
    expect(result.message.timestamp).to.equal(1234567890);
    expect(result.message.fluxUsdPriceE4).to.equal(577);
  });

  it('routes PriceModifierMessage version byte (0x04) to the price-modifier parser', () => {
    const bytes = encodePriceModifier({ updateDiscountBp: 10 });
    const result = dispatch(bytes);
    expect(result.kind).to.equal('price-modifier');
    assert(result.kind === 'price-modifier');
    expect(result.firstByte).to.equal(PRICE_MODIFIER_VERSION_BYTE);
    expect(result.message.fields).to.deep.equal({ updateDiscountBp: 10 });
  });

  it('routes OracleKeyMessage version byte (0x05) to the oracle-key parser', () => {
    const pubkey = new Uint8Array(33).fill(0xaa);
    pubkey[0] = 0x02;
    const bytes = encodeOracleKey({ role: ROLE.ORACLE, pubkey });
    const result = dispatch(bytes);
    expect(result.kind).to.equal('oracle-key');
    assert(result.kind === 'oracle-key');
    expect(result.firstByte).to.equal(ORACLE_KEY_MESSAGE_VERSION_BYTE);
    expect(result.message.pubkey[0]).to.equal(0x02);
  });

  it('routes UnclaimedPaymentMessage version byte (0x06) to the unclaimed-payment parser', () => {
    const hash = new Uint8Array(32).fill(0x5a);
    const result = dispatch(encodeUnclaimedPayment({ hash }));
    expect(result.kind).to.equal('unclaimed-payment');
    assert(result.kind === 'unclaimed-payment');
    expect(result.firstByte).to.equal(UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE);
    expect(result.message.hashHex).to.equal('5a'.repeat(32));
  });

  it('routes PolicyGroupMessage version byte (0x20) to the policy-group parser', () => {
    const bytes = encodeDefinition({
      groupId: 1,
      bitmap: 0,
      action: GROUP_ACTION.upsert,
    });
    const result = dispatch(bytes);
    expect(result.kind).to.equal('policy-group');
    assert(result.kind === 'policy-group');
    expect(result.firstByte).to.equal(POLICY_GROUP_VERSION_BYTE);
    expect(result.message.subtype).to.equal('definition');
    expect(result.message.groupId).to.equal(1);
  });

  // Each parser reports what it consumed; a payload with bytes past that is
  // not the message it parsed as, whichever format, and the dispatcher is the
  // one place every format passes through.
  it('refuses a payload with a byte past the end of the message, for every format', () => {
    const pubkey = new Uint8Array(33).fill(0xaa);
    pubkey[0] = 0x02;
    const messages = [
      encodePrice({ cpuRate: 3 }),
      encodeRate({ timestamp: 1234567890, fluxUsdPriceE4: 577 }),
      encodePriceModifier({ updateDiscountBp: 10 }),
      encodeOracleKey({ role: ROLE.ORACLE, pubkey }),
      encodeUnclaimedPayment({ hash: new Uint8Array(32).fill(0x5a) }),
      encodeDefinition({ groupId: 1, bitmap: 0, action: GROUP_ACTION.upsert }),
    ];
    for (const bytes of messages) {
      expect(dispatch(bytes).message?.bytesConsumed).to.equal(bytes.length);
      const longer = new Uint8Array([...bytes, 0x00]);
      let error;
      try { dispatch(longer); } catch (e) { error = e; }
      // The reason differs by format: a fixed-length message is the wrong
      // length, a tagged one reads the byte as a tag it cannot complete.
      expect(error, `0x${bytes[0]?.toString(16)}`).to.be.instanceOf(ValidationError);
    }
  });

  it('identifies legacy p_ first byte without parsing', () => {
    const bytes = new Uint8Array([0x70, 0x5f, 0x33, 0x5f, 0x31, 0x5f, 0x31]);
    const result = dispatch(bytes);
    expect(result.kind).to.equal('legacy-price');
    expect(result.message).to.equal(null);
    expect(result.firstByte).to.equal(LEGACY_PRICE_MESSAGE_FIRST_BYTE);
  });

  it('returns kind="unknown" for unrecognized first bytes', () => {
    // 0x07 is unassigned.
    for (const firstByte of [0xa5, 0x07]) {
      const result = dispatch(new Uint8Array([firstByte, 0x11, 0x22]));
      expect(result.kind).to.equal('unknown');
      expect(result.message).to.equal(null);
      expect(result.firstByte).to.equal(firstByte);
    }
  });

  it('propagates parse errors from recognized-version malformed payloads', () => {
    const bytes = new Uint8Array([0x02, 0x08]); // tag but no value
    expect(() => dispatch(bytes)).to.throw(ValidationError);
  });

  it('rejects an empty buffer', () => {
    expect(() => dispatch(new Uint8Array([]))).to.throw(ValidationError, /empty/);
  });

  it('rejects non-Uint8Array input', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
    expect(() => dispatch([0x02])).to.throw(TypeError, /Uint8Array/);
  });

  // The whole point of the conversion: a chain walker wrapping dispatch() must
  // be able to tell "the sender published rubbish" (skip it, log a warning)
  // from "our own parser was called wrongly" (a bug, do not swallow). The class
  // carries that, and every byte-level verdict carries a machine-readable code.
  describe('error class is the discriminator', () => {
    /** @type {Array<[string, Uint8Array, string]>} */
    const wireVerdicts = [
      ['empty payload', new Uint8Array([]), CODES.PAYLOAD_LENGTH_MISMATCH],
      ['truncated price message', new Uint8Array([0x02, 0x08]), CODES.PAYLOAD_LENGTH_MISMATCH],
      ['wrong-length rate message', new Uint8Array([0x03, 0x00]), CODES.PAYLOAD_LENGTH_MISMATCH],
      ['short policy-group header', new Uint8Array([0x20]), CODES.PAYLOAD_LENGTH_MISMATCH],
      ['unknown policy-group subtype', new Uint8Array([0x20, 0xff]), CODES.INVALID_VALUE],
    ];

    for (const [label, bytes, code] of wireVerdicts) {
      it(`${label} is a ValidationError carrying ${code}`, () => {
        try {
          dispatch(bytes);
          throw new Error('expected dispatch to throw');
        } catch (err) {
          expect(err).to.be.instanceOf(ValidationError);
          if (!(err instanceof ValidationError)) throw err;
          expect(err.errors.map((e) => e.code)).to.deep.equal([code]);
        }
      });
    }

    it('a caller bug stays a bare TypeError, outside the ValidationError channel', () => {
      let caught;
      try {
        // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
        dispatch('0x02');
      } catch (err) {
        caught = err;
      }
      expect(caught).to.be.instanceOf(TypeError);
      expect(caught).to.not.be.instanceOf(ValidationError);
      if (!(caught instanceof TypeError)) throw new Error('expected a TypeError');
      expect('errors' in caught ? caught.errors : undefined).to.equal(undefined);
    });
  });
});

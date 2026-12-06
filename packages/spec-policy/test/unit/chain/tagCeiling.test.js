import { expect } from 'chai';
import { encodeVarint } from '../../../src/chain/varint.js';
import * as PriceMessage from '../../../src/chain/PriceMessage.js';
import * as PriceModifierMessage from '../../../src/chain/PriceModifierMessage.js';

/**
 * A tag varint names a field number and a wire type. Read with `>>>`, the field
 * number wraps at 32 bits — so a tag of 2^32+8 reads as field 1 here while
 * every other parser sees field 536870913, does not recognise it, and ignores
 * it. Two readings of the same signed bytes.
 *
 * Nothing reachable can deliver one: the encoder cannot emit such a tag, and a
 * node only parses bytes from a self-send between recognised signers. It is
 * refused anyway, because a field number past protobuf's 2^29-1 ceiling is
 * malformed rather than a field from a later version.
 */
describe('a tag past the protobuf field-number ceiling', () => {
  const ALIASING_TAG = 2 ** 32 + 8; // field 1, wire type 0, once truncated
  const LEGAL_UNKNOWN_TAG = 8000; // field 1000, wire type 0

  /**
   * @param {number} version
   * @param {number} tag
   * @param {number} value
   */
  const message = (version, tag, value) => Uint8Array.from([
    version, ...encodeVarint(tag), ...encodeVarint(value),
  ]);

  it('PriceMessage refuses it, and still reads the field it would alias onto', () => {
    // The control pair: tag 8 IS field 1, so a parser that refused everything
    // would pass the first assertion without reading anything correctly.
    expect(PriceMessage.parse(message(0x02, 8, 5)).fields).to.deep.equal({ cpuRate: 5 });
    expect(() => PriceMessage.parse(message(0x02, ALIASING_TAG, 5)))
      .to.throw(/exceeds the protobuf maximum/);
  });

  it('PriceMessage still files a legal unknown field under unknown', () => {
    // The other control. Refusing high field numbers outright would break
    // forward compatibility, which is what `unknown` exists for.
    const parsed = PriceMessage.parse(message(0x02, LEGAL_UNKNOWN_TAG, 5));
    expect(parsed.fields).to.deep.equal({});
    expect([...parsed.unknown]).to.deep.equal([[1000, 5]]);
  });

  it('PriceModifierMessage refuses it', () => {
    expect(() => PriceModifierMessage.parse(message(0x04, ALIASING_TAG, 5)))
      .to.throw(/exceeds the protobuf maximum/);
  });
});

// Field number 0 is reserved by protobuf, so a parser refuses it rather than
// filing it under unknown.
describe('field number 0 is reserved', () => {
  /**
   * @param {number} version
   * @param {number} tag
   * @param {number} value
   */
  const message = (version, tag, value) => Uint8Array.from([
    version, ...encodeVarint(tag), ...encodeVarint(value),
  ]);

  it('PriceMessage refuses it, and reads field 1 beside it', () => {
    expect(PriceMessage.parse(message(0x02, 8, 5)).fields).to.deep.equal({ cpuRate: 5 });
    expect(() => PriceMessage.parse(message(0x02, 0, 5))).to.throw(/field number 0 is reserved/);
  });

  it('PriceModifierMessage refuses it', () => {
    expect(() => PriceModifierMessage.parse(message(0x04, 0, 5))).to.throw(/field number 0 is reserved/);
  });
});

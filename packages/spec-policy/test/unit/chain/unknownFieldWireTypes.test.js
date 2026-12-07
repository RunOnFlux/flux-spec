import { expect } from 'chai';
import { ValidationError } from '@runonflux/flux-spec';
import * as PriceMessage from '../../../src/chain/PriceMessage.js';
import * as PriceModifierMessage from '../../../src/chain/PriceModifierMessage.js';
import { encodeVarint, WIRE_TYPE } from '../../../src/chain/varint.js';

/**
 * A field from a later version, appended to a message each parser accepts
 * today, in every protobuf wire type. The two tagged formats share one rule:
 * a field this version does not name is skipped whatever its wire type among
 * the four protobuf still uses, groups are refused, and a field this version
 * does name is refused on any wire type but its own. The table is what holds
 * the two parsers to one rule.
 */
const FUTURE_FIELD = 100;
/** @param {number} wireType */
const tag = (wireType) => [...encodeVarint(FUTURE_FIELD * 8 + wireType)];
const FUTURE = {
  varint: { wireType: WIRE_TYPE.VARINT, bytes: [...tag(WIRE_TYPE.VARINT), ...encodeVarint(7)] },
  fixed64: { wireType: WIRE_TYPE.FIXED64, bytes: [...tag(WIRE_TYPE.FIXED64), 1, 2, 3, 4, 5, 6, 7, 8] },
  len: { wireType: WIRE_TYPE.LEN, bytes: [...tag(WIRE_TYPE.LEN), ...encodeVarint(3), 0x61, 0x62, 0x63] },
  startGroup: { wireType: WIRE_TYPE.START_GROUP, bytes: [...tag(WIRE_TYPE.START_GROUP)] },
  endGroup: { wireType: WIRE_TYPE.END_GROUP, bytes: [...tag(WIRE_TYPE.END_GROUP)] },
  fixed32: { wireType: WIRE_TYPE.FIXED32, bytes: [...tag(WIRE_TYPE.FIXED32), 1, 2, 3, 4] },
};
/** @type {Array<keyof typeof FUTURE>} */
const SKIPPED = ['varint', 'fixed64', 'len', 'fixed32'];
/** @type {Array<keyof typeof FUTURE>} */
const REFUSED = ['startGroup', 'endGroup'];

/**
 * @param {Uint8Array} bytes
 * @param {number[]} extra
 */
const append = (bytes, extra) => new Uint8Array([...bytes, ...extra]);

/**
 * @typedef {object} TaggedFormat
 * @property {string} name
 * @property {(bytes: Uint8Array) => ParsedFields} parse
 * @property {() => Uint8Array} base
 * @property {(m: ParsedFields) => boolean} intact
 * @property {number} knownTag
 */
/** @typedef {{fields: {[name: string]: number | undefined}}} ParsedFields */

/** @type {TaggedFormat[]} */
const FORMATS = [
  {
    name: 'PriceMessage',
    parse: PriceMessage.parse,
    base: () => PriceMessage.encode({ cpuRate: 142857 }),
    intact: (m) => m.fields['cpuRate'] === 142857,
    knownTag: PriceMessage.TAG_BY_NAME.cpuRate,
  },
  {
    name: 'PriceModifierMessage',
    parse: PriceModifierMessage.parse,
    base: () => PriceModifierMessage.encode({ updateDiscountBp: 300 }),
    intact: (m) => m.fields['updateDiscountBp'] === 300,
    knownTag: PriceModifierMessage.TAG_BY_NAME.updateDiscountBp,
  },
];

describe('a field from a later version, in every wire type, against every tagged format', () => {
  for (const format of FORMATS) {
    describe(format.name, () => {
      it('parses the base message', () => {
        expect(format.intact(format.parse(format.base()))).to.equal(true);
      });

      for (const kind of SKIPPED) {
        it(`skips an unknown ${kind} field and keeps what it understands`, () => {
          const parsed = format.parse(append(format.base(), FUTURE[kind].bytes));
          expect(format.intact(parsed)).to.equal(true);
        });
      }

      for (const kind of REFUSED) {
        it(`refuses an unknown ${kind} field`, () => {
          expect(() => format.parse(append(format.base(), FUTURE[kind].bytes))).to.throw(ValidationError);
        });
      }

      it('refuses an unknown length-delimited field that runs past the buffer', () => {
        const truncated = [...tag(WIRE_TYPE.LEN), ...encodeVarint(9), 0x61];
        expect(() => format.parse(append(format.base(), truncated))).to.throw(ValidationError);
      });

      it('refuses a field it names on a wire type that is not its own', () => {
        const wrongType = [...encodeVarint(format.knownTag * 8 + WIRE_TYPE.LEN), ...encodeVarint(1), 0x61];
        expect(() => format.parse(append(format.base(), wrongType))).to.throw(ValidationError);
      });
    });
  }
});

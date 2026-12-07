import { expect } from 'chai';
import * as PriceMessage from '../../../src/chain/PriceMessage.js';
import * as PriceModifierMessage from '../../../src/chain/PriceModifierMessage.js';
import { encodePriceBatched } from '../../../src/chain/payloadBuilder.js';
import { calibrateCommodityRates } from '../../../src/chain/calibration.js';
import { encodeGrantBitmap } from '../../../src/chain/featureBits.js';

/**
 * Every name an object inherits, at every place a caller's key is checked
 * against a lookup table. A table read that walks the prototype would answer
 * `constructor` with a function, which an encoder would emit as field
 * number 0. Each guard must answer the same way for these as for a name
 * nobody has ever used.
 */
const INHERITED = Object.getOwnPropertyNames(Object.prototype);

/** @type {Array<[string, (name: string) => unknown, RegExp]>} */
const GUARDS = [
  ['PriceMessage.encode', (name) => PriceMessage.encode({ [name]: 5 }), /unknown field name/],
  ['PriceModifierMessage.encode', (name) => PriceModifierMessage.encode({ [name]: 5 }), /unknown field name/],
  ['encodePriceBatched', (name) => encodePriceBatched({ [name]: 5 }), /unknown price field/],
  ['calibrateCommodityRates', (name) => calibrateCommodityRates({ [name]: 0.15 }), /unknown sticker rate/],
  ['encodeGrantBitmap', (name) => encodeGrantBitmap({ [name]: true }), /unknown feature name/],
];

describe('a name every object inherits is unknown to every lookup table', () => {
  it('covers the whole prototype', () => {
    expect(INHERITED).to.include('constructor');
    expect(INHERITED.length).to.be.at.least(12);
  });

  for (const [label, call, refusal] of GUARDS) {
    describe(label, () => {
      it('refuses a name nobody has ever used', () => {
        expect(() => call('definitelyNotAField')).to.throw(refusal);
      });

      for (const name of INHERITED) {
        it(`refuses "${name}" the same way`, () => {
          expect(() => call(name)).to.throw(refusal);
        });
      }
    });
  }
});

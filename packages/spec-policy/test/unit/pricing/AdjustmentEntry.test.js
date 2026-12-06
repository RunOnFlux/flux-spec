import { expect } from 'chai';
import {
  validateAdjustmentEntry,
  computeAdjustmentAmount,
  applyAdjustments,
} from '../../../src/pricing/AdjustmentEntry.js';

/** @typedef {import('../../../src/pricing/types.js').AdjustmentEntry} AdjustmentEntry */

describe('AdjustmentEntry', () => {
  describe('validateAdjustmentEntry', () => {
    it('accepts a valid basisPoints entry', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'test', type: 'basisPoints', value: 2000, target: 'total', reason: 'x' },
        'discount',
      )).to.not.throw();
    });

    it('accepts a valid flat entry', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'test', type: 'flat', value: 500, target: 'commodity', reason: 'x' },
        'surcharge',
      )).to.not.throw();
    });

    it('accepts a valid perUnit entry', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'test', type: 'perUnit', value: 10, units: 5, target: 'features', reason: 'x' },
        'surcharge',
      )).to.not.throw();
    });

    it('rejects unknown type', () => {
      expect(() => validateAdjustmentEntry(
        // @ts-expect-error a caller in plain JavaScript can pass an unknown type
        { name: 'bad', type: 'bogus', value: 10, target: 'total', reason: 'x' },
        'discount',
      )).to.throw(TypeError, /unknown type/);
    });

    it('rejects a discount basisPoints above 100% (10000)', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'bad', type: 'basisPoints', value: 10001, target: 'total', reason: 'x' },
        'discount',
      )).to.throw(TypeError, /0-10000/);
    });

    it('accepts a discount at the 100% maximum (10000)', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'test', type: 'basisPoints', value: 10000, target: 'total', reason: 'x' },
        'discount',
      )).to.not.throw();
    });

    it('accepts a surcharge basisPoints above 100% (a markup has no hard ceiling)', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'big-surcharge', type: 'basisPoints', value: 20000, target: 'commodity', reason: 'x' },
        'surcharge',
      )).to.not.throw();
    });

    it('rejects a surcharge basisPoints above the generous markup bound (100000)', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'absurd', type: 'basisPoints', value: 100001, target: 'commodity', reason: 'x' },
        'surcharge',
      )).to.throw(TypeError, /0-100000/);
    });

    it('accepts a zero basisPoints value (no-op)', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'test', type: 'basisPoints', value: 0, target: 'total', reason: 'x' },
        'surcharge',
      )).to.not.throw();
    });

    it('rejects negative value', () => {
      expect(() => validateAdjustmentEntry(
        { name: 'bad', type: 'flat', value: -10, target: 'total', reason: 'x' },
        'surcharge',
      )).to.throw(TypeError, /non-negative/);
    });

    it('rejects perUnit without units', () => {
      expect(() => validateAdjustmentEntry(
        // @ts-expect-error a caller in plain JavaScript can omit the units of a perUnit entry
        { name: 'bad', type: 'perUnit', value: 10, target: 'total', reason: 'x' },
        'surcharge',
      )).to.throw(TypeError, /units/);
    });

    it('rejects unknown target', () => {
      expect(() => validateAdjustmentEntry(
        // @ts-expect-error a caller in plain JavaScript can pass an unknown target
        { name: 'bad', type: 'flat', value: 10, target: 'moon', reason: 'x' },
        'surcharge',
      )).to.throw(Error, /unknown target/);
    });
  });

  describe('computeAdjustmentAmount', () => {
    it('computes basisPoints of subtotal', () => {
      /** @type {AdjustmentEntry} */
      const entry = { name: 'x', type: 'basisPoints', value: 2000, target: 'total', reason: 'x' };
      expect(computeAdjustmentAmount(entry, 10000)).to.equal(2000);
    });

    it('computes a fractional-percent basisPoints value (5.3%, inexpressible in integer percent)', () => {
      /** @type {AdjustmentEntry} */
      const entry = { name: 'x', type: 'basisPoints', value: 530, target: 'total', reason: 'x' };
      expect(computeAdjustmentAmount(entry, 1000000)).to.equal(53000);
    });

    it('returns flat value regardless of subtotal', () => {
      /** @type {AdjustmentEntry} */
      const entry = { name: 'x', type: 'flat', value: 500, target: 'total', reason: 'x' };
      expect(computeAdjustmentAmount(entry, 10000)).to.equal(500);
    });

    it('multiplies value by units for perUnit', () => {
      /** @type {AdjustmentEntry} */
      const entry = { name: 'x', type: 'perUnit', value: 10, units: 7, target: 'total', reason: 'x' };
      expect(computeAdjustmentAmount(entry, 10000)).to.equal(70);
    });
  });

  describe('applyAdjustments', () => {
    it('adds a basisPoints surcharge to commodity subtotal', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 's', type: 'basisPoints', value: 1000, target: 'commodity', reason: 'x' },
      ];
      const result = applyAdjustments(10000, 5000, entries, 'add');
      expect(result).to.equal(16000);
    });

    it('subtracts a basisPoints discount from total', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 'd', type: 'basisPoints', value: 2000, target: 'total', reason: 'x' },
      ];
      const result = applyAdjustments(10000, 5000, entries, 'subtract');
      expect(result).to.equal(12000);
    });

    it('applies a fractional-percent surcharge (5.3%, only expressible in basis points)', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 's', type: 'basisPoints', value: 530, target: 'total', reason: 'x' },
      ];
      const result = applyAdjustments(1000000, 0, entries, 'add');
      expect(result).to.equal(1053000);
    });

    it('adds a flat surcharge', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 's', type: 'flat', value: 500, target: 'total', reason: 'x' },
      ];
      const result = applyAdjustments(10000, 5000, entries, 'add');
      expect(result).to.equal(15500);
    });

    it('adds a perUnit surcharge', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 's', type: 'perUnit', value: 100, units: 10, target: 'commodity', reason: 'x' },
      ];
      const result = applyAdjustments(10000, 5000, entries, 'add');
      expect(result).to.equal(16000);
    });

    it('subtracts a flat discount from total', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 'd', type: 'flat', value: 300, target: 'total', reason: 'x' },
      ];
      const result = applyAdjustments(10000, 5000, entries, 'subtract');
      expect(result).to.equal(14700);
    });

    it('subtracts a perUnit discount from features', () => {
      /** @type {AdjustmentEntry[]} */
      const entries = [
        { name: 'd', type: 'perUnit', value: 50, units: 4, target: 'features', reason: 'x' },
      ];
      const result = applyAdjustments(10000, 5000, entries, 'subtract');
      expect(result).to.equal(14800);
    });

    it('returns gross unchanged for empty entries', () => {
      const result = applyAdjustments(10000, 5000, [], 'add');
      expect(result).to.equal(15000);
    });
  });
});

import { expect } from 'chai';
import {
  fluxNativeMicrodollars,
  calibrateCommodityRates,
} from '../../../src/chain/calibration.js';

describe('calibration', () => {
  describe('fluxNativeMicrodollars', () => {
    it('discounts a sticker USD rate by the fiat markup, in microdollars', () => {
      // $0.15 / 1.05 = 142857.14... -> 142857 (the launch cpuRate)
      expect(fluxNativeMicrodollars(0.15, 500)).to.equal(142857);
      expect(fluxNativeMicrodollars(0.05, 500)).to.equal(47619);
      expect(fluxNativeMicrodollars(0.02, 500)).to.equal(19048);
      expect(fluxNativeMicrodollars(2.00, 500)).to.equal(1904762);
      expect(fluxNativeMicrodollars(0.99, 500)).to.equal(942857);
    });

    it('defaults to a 500 bp (5%) markup', () => {
      expect(fluxNativeMicrodollars(0.15)).to.equal(142857);
    });

    it('a zero markup leaves the sticker rate unscaled (just USD -> microdollars)', () => {
      expect(fluxNativeMicrodollars(0.15, 0)).to.equal(150000);
    });

    it('calibrates a zero sticker rate to zero', () => {
      expect(fluxNativeMicrodollars(0, 500)).to.equal(0);
    });

    it('rejects a negative or non-finite sticker rate', () => {
      expect(() => fluxNativeMicrodollars(-1, 500)).to.throw(TypeError);
      expect(() => fluxNativeMicrodollars(Number.NaN, 500)).to.throw(TypeError);
    });

    it('rejects a non-integer or negative markup', () => {
      expect(() => fluxNativeMicrodollars(0.15, 5.5)).to.throw(TypeError);
      expect(() => fluxNativeMicrodollars(0.15, -1)).to.throw(TypeError);
    });
  });

  describe('calibrateCommodityRates', () => {
    it('reproduces the committed launch commodity rates from the operational stickers', () => {
      // Operational USD rates (2026-04-29 snapshot) -> the values in bootstrap.json.
      const rates = calibrateCommodityRates({
        cpu: 0.15, memory: 0.05, storage: 0.02, stdPort: 0,
        premPort: 2.00, staticIp: 2.00, minPrice: 0.99,
      });
      expect(rates).to.deep.equal({
        cpuRate: 142857,
        memoryRate: 47619,
        storageRate: 19048,
        stdPortRate: 0,
        premPortRate: 1904762,
        staticIpRate: 1904762,
        minPrice: 942857,
      });
    });

    it('calibrates only the sticker keys present', () => {
      expect(calibrateCommodityRates({ cpu: 0.15 })).to.deep.equal({ cpuRate: 142857 });
    });

    it('rejects an unknown sticker key (typo guard)', () => {
      expect(() => calibrateCommodityRates({ cpuRate: 0.15 })).to.throw(/unknown sticker rate/);
    });

    it('honours a custom fiat markup', () => {
      expect(calibrateCommodityRates({ cpu: 0.15 }, { fiatMarkupBp: 0 }).cpuRate).to.equal(150000);
    });
  });
});

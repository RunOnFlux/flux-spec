import { expect } from 'chai';
import { roundUpToCharmPrice, fiatPrice } from '../../../src/pricing/charmPrice.js';
import * as policy from '../../../src/index.js';

describe('roundUpToCharmPrice', () => {
  it('rounds up to the next .49 or .99', () => {
    expect(roundUpToCharmPrice(1.12)).to.equal('1.49');
    expect(roundUpToCharmPrice(1.5)).to.equal('1.99');
    expect(roundUpToCharmPrice(16)).to.equal('16.49');
    expect(roundUpToCharmPrice(0.01)).to.equal('0.49');
  });

  it('keeps a price that already ends in .49 or .99', () => {
    expect(roundUpToCharmPrice(1.49)).to.equal('1.49');
    expect(roundUpToCharmPrice(1.99)).to.equal('1.99');
  });

  it('is not pushed past .49 by float noise', () => {
    // 2.49 x 100 is 249.00000000000003, and 16.49 x 100 is 1648.9999999999998.
    expect(roundUpToCharmPrice(2.49)).to.equal('2.49');
    expect(roundUpToCharmPrice(16.49)).to.equal('16.49');
  });

  it('works to the nearest cent, so half a cent past .49 goes to .99', () => {
    expect(roundUpToCharmPrice(1.495)).to.equal('1.99');
    expect(roundUpToCharmPrice(1.494)).to.equal('1.49');
  });

  it('reads a price given as a string, as the legacy quote carries it', () => {
    expect(roundUpToCharmPrice('2.50')).to.equal('2.99');
  });

  it('leaves nothing to pay at nothing', () => {
    expect(roundUpToCharmPrice(0)).to.equal('0.00');
  });

  it('refuses a price that is not a non-negative number', () => {
    expect(() => roundUpToCharmPrice(-1)).to.throw(TypeError);
    expect(() => roundUpToCharmPrice('abc')).to.throw(TypeError);
    expect(() => roundUpToCharmPrice(Infinity)).to.throw(TypeError);
  });
});

describe('fiatPrice', () => {
  it('adds the markup, then rounds up to .49/.99', () => {
    // 1.20 x 1.05 = 1.26.
    expect(fiatPrice(1.2, 500)).to.equal(1.49);
    // 9.60 x 1.05 = 10.08.
    expect(fiatPrice(9.6, 500)).to.equal(10.49);
  });

  it('rounds the network price itself when there is no markup', () => {
    expect(fiatPrice(1.2, 0)).to.equal(1.49);
  });

  it('leaves a free update free', () => {
    expect(fiatPrice(0, 500)).to.equal(0);
  });

  it('refuses a markup that is not a non-negative integer', () => {
    expect(() => fiatPrice(1, -1)).to.throw(TypeError);
    expect(() => fiatPrice(1, 2.5)).to.throw(TypeError);
  });

  it('is what the package exports', () => {
    expect(policy.fiatPrice).to.equal(fiatPrice);
    expect(policy.roundUpToCharmPrice).to.equal(roundUpToCharmPrice);
    expect(policy).to.not.have.property('LEGACY_SYNCTHING_DISCOUNT_BP');
  });
});

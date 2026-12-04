import { expect } from 'chai';
import { present } from '../src/present.js';

describe('present', () => {
  it('returns a value that is there, falsy ones included', () => {
    expect(present('a')).to.equal('a');
    expect(present(0)).to.equal(0);
    expect(present('')).to.equal('');
    expect(present(null)).to.equal(null);
  });

  it('throws for undefined', () => {
    expect(() => present(undefined)).to.throw(Error, /not there/);
    expect(() => present([1][1])).to.throw(Error);
  });
});

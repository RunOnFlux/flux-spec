import { expect } from 'chai';
import { present } from '../src/present.js';

describe('present', () => {
  it('returns a value that is there, falsy ones included', () => {
    expect(present('a', 'a letter')).to.equal('a');
    expect(present(0, 'a count')).to.equal(0);
    expect(present('', 'a text')).to.equal('');
    expect(present(null, 'a slot')).to.equal(null);
  });

  it('throws for undefined, naming what is missing', () => {
    expect(() => present(undefined, 'the port')).to.throw(Error, 'the port is not there');
    expect(() => present([1][1], 'the second element')).to.throw(Error, 'the second element is not there');
  });
});

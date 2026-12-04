import { expect } from 'chai';
import { entriesOf, keysOf, fromKeys, hasOwnKey } from '../src/typedObject.js';

describe('typedObject', () => {
  const table = Object.freeze({ a: 1, b: 2 });

  it('entriesOf and keysOf answer as Object.entries and Object.keys', () => {
    expect(entriesOf(table)).to.deep.equal([['a', 1], ['b', 2]]);
    expect(keysOf(table)).to.deep.equal(['a', 'b']);
  });

  it('fromKeys builds a table of every key, in order', () => {
    const built = fromKeys(['x', 'y'], (key) => key.toUpperCase());
    expect(built).to.deep.equal({ x: 'X', y: 'Y' });
    expect(Object.keys(built)).to.deep.equal(['x', 'y']);
  });

  it('hasOwnKey answers own properties only', () => {
    expect(hasOwnKey(table, 'a')).to.be.true;
    expect(hasOwnKey(table, 'c')).to.be.false;
    expect(hasOwnKey(table, 'toString')).to.be.false;
    expect(hasOwnKey(table, '__proto__')).to.be.false;
  });
});

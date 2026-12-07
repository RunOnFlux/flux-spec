import { expect } from 'chai';
import { deepEqual, omit } from '../src/compare.js';

describe('deepEqual', () => {
  it('returns true for identical primitives', () => {
    expect(deepEqual(1, 1)).to.be.true;
    expect(deepEqual('a', 'a')).to.be.true;
    expect(deepEqual(true, true)).to.be.true;
  });

  it('returns false for different primitives', () => {
    expect(deepEqual(1, 2)).to.be.false;
    expect(deepEqual('a', 'b')).to.be.false;
  });

  it('returns true for both null', () => {
    expect(deepEqual(null, null)).to.be.true;
  });

  it('returns true for null and undefined', () => {
    expect(deepEqual(null, undefined)).to.be.true;
  });

  it('returns false for null vs value', () => {
    expect(deepEqual(null, 1)).to.be.false;
    expect(deepEqual('a', null)).to.be.false;
  });

  it('returns true for equal objects regardless of key order', () => {
    expect(deepEqual({ b: 1, a: 2 }, { a: 2, b: 1 })).to.be.true;
  });

  it('returns true for deeply nested equal objects', () => {
    expect(deepEqual(
      { x: { b: 1, a: 2 }, y: [1, 2] },
      { y: [1, 2], x: { a: 2, b: 1 } },
    )).to.be.true;
  });

  it('returns false for different objects', () => {
    expect(deepEqual({ a: 1 }, { a: 2 })).to.be.false;
  });

  it('returns true for equal arrays', () => {
    expect(deepEqual([1, 2, 3], [1, 2, 3])).to.be.true;
  });

  it('returns false for different arrays', () => {
    expect(deepEqual([1, 2], [1, 3])).to.be.false;
  });

  it('returns false for different array lengths', () => {
    expect(deepEqual([1], [1, 2])).to.be.false;
  });
});

describe('omit', () => {
  it('drops the named keys and copies the rest', () => {
    expect(omit({ a: 1, b: 2, c: 3 }, ['b'])).to.deep.equal({ a: 1, c: 3 });
  });

  it('keeps every key as data: an own __proto__ key stays an own key, never the prototype', () => {
    const kept = /** @type {Record<string, unknown>} */ (omit(JSON.parse('{"__proto__": {"cpu": 64}, "memory": 1}'), ['memory']));
    expect(Object.getPrototypeOf(kept)).to.equal(Object.prototype);
    expect(kept['cpu']).to.equal(undefined);
    expect(Object.keys(kept)).to.deep.equal(['__proto__']);
  });
});

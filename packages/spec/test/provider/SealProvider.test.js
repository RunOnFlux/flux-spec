import { assert, expect } from 'chai';
import { SealProvider } from '../../src/index.js';

describe('SealProvider', () => {
  it('cannot be constructed itself', () => {
    expect(() => new SealProvider()).to.throw(/abstract/);
  });

  it('names every operation a subclass leaves out', async () => {
    class Empty extends SealProvider {}
    const empty = new Empty();
    assert.instanceOf(empty, SealProvider);
    expect(() => empty.alg).to.throw(/alg/);
    /** @type {('generateKeypair' | 'publicKeyFor' | 'seal' | 'open')[]} */
    const methods = ['generateKeypair', 'publicKeyFor', 'seal', 'open'];
    for (const method of methods) {
      let error;
      // @ts-expect-error a caller in plain JavaScript can call each operation with an empty argument
      try { await empty[method]({}); } catch (e) { assert.instanceOf(e, Error); error = e; }
      expect(error?.message, method).to.match(new RegExp(`Not implemented: ${method}`));
    }
  });
});

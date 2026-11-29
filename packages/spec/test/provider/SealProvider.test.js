import { expect } from 'chai';
import { SealProvider } from '../../src/index.js';

describe('SealProvider', () => {
  it('cannot be constructed itself', () => {
    expect(() => new SealProvider()).to.throw(/abstract/);
  });

  it('names every operation a subclass leaves out', async () => {
    class Empty extends SealProvider {}
    const empty = new Empty();
    expect(empty).to.be.instanceOf(SealProvider);
    expect(() => empty.alg).to.throw(/alg/);
    for (const method of ['generateKeypair', 'publicKeyFor', 'seal', 'open']) {
      let error;
      try { await empty[method]({}); } catch (e) { error = e; }
      expect(error?.message, method).to.match(new RegExp(`Not implemented: ${method}`));
    }
  });
});

import { expect } from 'chai';
import { meshComponentSlot } from '../src/mesh.js';

// The golden vectors pin the slot derivation forever: it is the low 32 bits of
// every component's overlay address, computed independently on every node, and
// changing it renumbers live overlays. Expected values were computed by an
// independent implementation (python hashlib) — if an assertion fails, the
// code is wrong; do not update the vector.
describe('meshComponentSlot', () => {
  it('matches the golden vectors', () => {
    expect(meshComponentSlot('myblog', 'web')).to.equal(191014375);
    expect(meshComponentSlot('myblog', 'mysql')).to.equal(1052200315);
  });

  it('mixes the app name in, so colliding pairs are per-app accidents', () => {
    expect(meshComponentSlot('other-app', 'web')).to.equal(2132115880);
  });

  it('stays within 32 bits', () => {
    // c8682/c54529 under my-app is a known colliding pair near the top of the
    // range (also exercised by the validateSemantics gate test).
    expect(meshComponentSlot('my-app', 'c8682')).to.equal(4249286390);
    expect(meshComponentSlot('my-app', 'c54529')).to.equal(4249286390);
  });

  it('rejects empty inputs', () => {
    expect(() => meshComponentSlot('', 'web')).to.throw(TypeError);
    expect(() => meshComponentSlot('myblog', '')).to.throw(TypeError);
  });
});

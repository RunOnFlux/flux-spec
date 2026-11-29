import { expect } from 'chai';
import { imageFitsRootFs } from '../src/imageFit.js';

describe('imageFitsRootFs', () => {
  it('accepts an image smaller than the reserve', () => {
    expect(imageFitsRootFs(2, 1.5e9)).to.equal(true);
  });

  it('accepts an image exactly at the reserve boundary', () => {
    expect(imageFitsRootFs(2, 2e9)).to.equal(true);
  });

  it('rejects an image larger than the reserve', () => {
    expect(imageFitsRootFs(2, 2e9 + 1)).to.equal(false);
  });

  it('treats a zero reserve as fitting only a zero-byte image', () => {
    expect(imageFitsRootFs(0, 0)).to.equal(true);
    expect(imageFitsRootFs(0, 1)).to.equal(false);
  });
});

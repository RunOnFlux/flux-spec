import { expect } from 'chai';
import { Dependency } from '../../src/component/Dependency.js';

describe('Dependency', () => {
  it('reads its condition, and refuses a form without one', () => {
    expect(Dependency.from({ condition: 'healthy' }).condition).to.equal('healthy');
    // @ts-expect-error a caller in plain JavaScript can leave out the condition
    expect(() => Dependency.from({})).to.throw(TypeError, /condition/);
  });

  it('equals by its condition', () => {
    expect(Dependency.from({ condition: 'healthy' }).equals(Dependency.from({ condition: 'healthy' }))).to.equal(true);
    expect(Dependency.from({ condition: 'healthy' }).equals(Dependency.from({ condition: 'started' }))).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass anything
    expect(Dependency.from({ condition: 'healthy' }).equals({ condition: 'healthy' })).to.equal(false);
  });

  it('has one form, its condition required', () => {
    expect(Dependency.from({ condition: 'started' }).toCanonical()).to.deep.equal({ condition: 'started' });
    expect(Dependency.from({ condition: 'started' }).serialize()).to.deep.equal({ condition: 'started' });
  });
});

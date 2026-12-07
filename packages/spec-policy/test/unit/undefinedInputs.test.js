import { expect } from 'chai';
import { PricingEngine, buildGroupDefinition, buildGroupMembership } from '../../src/index.js';

// An optional field of an input object reads the same left out or passed as
// undefined. Each case passes undefined for every optional field it names and
// expects the answer given with the field left out; the type check of this
// file holds the declarations to it.

describe('an optional input field passed as undefined reads as left out', () => {
  it('a group definition and membership without an action', () => {
    expect(buildGroupDefinition({ groupId: 1, grants: 0, action: undefined }))
      .to.deep.equal(buildGroupDefinition({ groupId: 1, grants: 0 }));
    const fluxids = ['1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm'];
    expect(buildGroupMembership({ groupId: 1, fluxids, action: undefined }))
      .to.deep.equal(buildGroupMembership({ groupId: 1, fluxids }));
  });

  it('price histories without prices, rates or modifiers', () => {
    const at = { time: 0, height: 1 };
    expect(PricingEngine.inForceAt({ prices: undefined, rates: undefined, modifiers: undefined }, at))
      .to.deep.equal(PricingEngine.inForceAt({}, at));
  });
});

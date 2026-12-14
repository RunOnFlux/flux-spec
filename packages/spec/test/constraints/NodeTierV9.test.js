import { expect } from 'chai';
import { NodeTierV9 } from '../../src/constraints/NodeTierV9.js';
import canonical from '../../schemas/v9/canonical.schema.js';
import submission from '../../schemas/v9/submission.schema.js';

describe('NodeTierV9', () => {
  it('defines three tiers: CUMULUS, NIMBUS, STRATUS', () => {
    const tiers = NodeTierV9.tiers;
    expect(Object.keys(tiers)).to.deep.equal(['CUMULUS', 'NIMBUS', 'STRATUS']);
  });

  it('STRATUS is the largest tier', () => {
    const tiers = NodeTierV9.tiers;
    expect(tiers.STRATUS.cpu).to.be.above(tiers.NIMBUS.cpu);
    expect(tiers.STRATUS.memoryMb).to.be.above(tiers.NIMBUS.memoryMb);
    expect(tiers.STRATUS.diskGb).to.be.above(tiers.NIMBUS.diskGb);
  });

  it('systemReserved is positive', () => {
    const reserved = NodeTierV9.systemReserved;
    expect(reserved.cpu).to.be.above(0);
    expect(reserved.memoryMb).to.be.above(0);
    expect(reserved.diskGb).to.be.above(0);
  });

  it('maxAppResources has the cpu and memory of STRATUS minus systemReserved', () => {
    const max = NodeTierV9.maxAppResources();
    const stratus = NodeTierV9.tiers.STRATUS;
    const reserved = NodeTierV9.systemReserved;
    expect(max.cpu).to.equal(stratus.cpu - reserved.cpu);
    expect(max.memoryMb).to.equal(stratus.memoryMb - reserved.memoryMb);
  });

  it('maxAppResources has the documented values', () => {
    const max = NodeTierV9.maxAppResources();
    expect(max.cpu).to.equal(14);
    expect(max.memoryMb).to.equal(57000);
    expect(max.diskGb).to.equal(850);
  });

  for (const [name, schema] of Object.entries({ canonical, submission })) {
    it(`each disk field of the ${name} schema admits what one app may have`, () => {
      const { component, persistentStorage } = schema.$defs;
      const max = NodeTierV9.maxAppResources().diskGb;
      expect(component.properties.swapGb.maximum).to.equal(max);
      expect(component.properties.rootFsGb.maximum).to.equal(max);
      expect(persistentStorage.properties.sizeGb.maximum).to.equal(max);
    });
  }

  it('available(tier) subtracts systemReserved', () => {
    const cumulus = NodeTierV9.available('CUMULUS');
    const reserved = NodeTierV9.systemReserved;
    expect(cumulus.cpu).to.equal(NodeTierV9.tiers.CUMULUS.cpu - reserved.cpu);
  });

  it('throws for unknown tier', () => {
    expect(() => NodeTierV9.available('UNKNOWN')).to.throw('Unknown tier');
  });
});

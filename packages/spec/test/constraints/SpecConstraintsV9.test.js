import { expect } from 'chai';
import { SpecConstraintsV9 } from '../../src/constraints/SpecConstraintsV9.js';
import { NodeTierV9 } from '../../src/constraints/NodeTierV9.js';
import { PLATFORM_VOLUME_ENTRIES } from '../../src/platformVolumeEntries.js';

describe('SpecConstraintsV9', () => {
  describe('resourceLimits', () => {
    it('matches NodeTierV9.maxAppResources()', () => {
      expect(SpecConstraintsV9.resourceLimits).to.deep.equal(
        NodeTierV9.maxAppResources(),
      );
    });

    it('has expected values', () => {
      const limits = SpecConstraintsV9.resourceLimits;
      expect(limits.cpu).to.equal(14);
      expect(limits.memoryMb).to.equal(57000);
      expect(limits.diskGb).to.equal(780);
    });
  });

  describe('reservedMountSources', () => {
    it('is the volume root, its parent, and every platform entry', () => {
      expect(SpecConstraintsV9.reservedMountSources)
        .to.deep.equal(['.', '..', ...PLATFORM_VOLUME_ENTRIES]);
    });

    it('takes nothing from the owner that the platform does not use', () => {
      // 'backups' has never been a platform directory; 11 permanent messages
      // name it as a legacy mount.
      expect(SpecConstraintsV9.reservedMountSources).to.not.include('backups');
    });
  });
});

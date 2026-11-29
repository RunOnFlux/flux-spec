import { expect } from 'chai';
import { SOFT_FORK_EFFECTIVE_DEPTH as InternalDepth } from '../../src/constants.js';
import { SOFT_FORK_EFFECTIVE_DEPTH as PackageDepth } from '@runonflux/flux-spec-policy';

describe('spec-policy constants', () => {
  describe('SOFT_FORK_EFFECTIVE_DEPTH', () => {
    it('equals 40 to match fluxd MAX_REORG_LENGTH', () => {
      // Pinned to fluxd's MAX_REORG_LENGTH = 40. If fluxd changes
      // its reorg limit, this must be updated in a coordinated
      // FluxOS release.
      expect(InternalDepth).to.equal(40);
    });

    it('is reachable through the @runonflux/flux-spec-policy package entry point', () => {
      // Verifies the package.json `exports` map wires the constant
      // through so external consumers can `import { SOFT_FORK_EFFECTIVE_DEPTH }
      // from '@runonflux/flux-spec-policy'` without knowing internal paths.
      expect(PackageDepth).to.equal(InternalDepth);
    });
  });
});

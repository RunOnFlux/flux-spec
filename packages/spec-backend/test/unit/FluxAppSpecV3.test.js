import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';
import { testFlatBasics } from './helpers/spec-test-helpers.js';
import '../../src/index.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v3;

describe('FluxAppSpecV3', () => {
  testFlatBasics(FluxAppSpecV3, fixtures, 3);

  describe('v3-specific', () => {
    it('has instances field', () => {
      const spec = FluxAppSpecV3.deserialize(fixtures[0], { chain: Chain.MAIN });
      expect(spec.instances).to.be.a('number');
      expect(spec.instances).to.be.at.least(3);
    });

    it('allSerializations returns current and legacy owner/repotag orderings', () => {
      const spec = FluxAppSpecV3.deserialize(fixtures[0], { chain: Chain.MAIN });
      const serializations = spec.allSerializations();
      expect(serializations).to.have.length(2);

      const currentKeys = Object.keys(serializations[0]);
      const legacyKeys = Object.keys(serializations[1]);
      expect(currentKeys.indexOf('owner')).to.be.lessThan(currentKeys.indexOf('repotag'));
      expect(legacyKeys.indexOf('repotag')).to.be.lessThan(legacyKeys.indexOf('owner'));
    });
  });
});

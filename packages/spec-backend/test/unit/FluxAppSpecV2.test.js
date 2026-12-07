import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV2 } from '../../src/spec/FluxAppSpecV2.js';
import { firstOf, present, testFlatBasics } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v2;

describe('FluxAppSpecV2', () => {
  testFlatBasics(FluxAppSpecV2, fixtures, 2);

  describe('v2-specific', () => {
    it('has array ports (not singular)', () => {
      const doc = firstOf(fixtures);
      expect(doc.ports).to.be.an('array');
      expect(doc.containerPorts).to.be.an('array');
    });

    it('has domains array', () => {
      const doc = firstOf(fixtures);
      expect(doc.domains).to.be.an('array');
    });

    it('uses enviromentParameters typo (not environmentParameters)', () => {
      const doc = firstOf(fixtures);
      expect(doc).to.have.property('enviromentParameters');
      expect(doc).to.not.have.property('environmentParameters');
    });

    it('allSerializations returns current and legacy owner/repotag orderings', () => {
      const spec = FluxAppSpecV2.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const serializations = spec.allSerializations();
      expect(serializations).to.have.length(2);

      const currentKeys = Object.keys(firstOf(serializations));
      const legacyKeys = Object.keys(present(serializations[1]));
      expect(currentKeys.indexOf('owner')).to.be.lessThan(currentKeys.indexOf('repotag'));
      expect(legacyKeys.indexOf('repotag')).to.be.lessThan(legacyKeys.indexOf('owner'));
    });
  });
});

import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { firstOf, testComposeBasics } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v4;

describe('FluxAppSpecV4', () => {
  testComposeBasics(FluxAppSpecV4, fixtures, 4);

  describe('v4-specific', () => {
    it('first compose version — has compose array', () => {
      const doc = firstOf(fixtures);
      expect(doc.compose).to.be.an('array');
      expect(doc.compose.length).to.be.at.least(1);
    });

    it('components have tiered field', () => {
      const spec = FluxAppSpecV4.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const comp = firstOf(Object.values(spec.components));
      // v4 components have tiered — the raw field should be accessible
      const doc = firstOf(fixtures);
      expect(typeof firstOf(doc.compose).tiered).to.equal('boolean');
    });

    it('does not have allSerializations (single ordering)', () => {
      const spec = FluxAppSpecV4.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(typeof Reflect.get(spec, 'allSerializations')).to.not.equal('function');
    });
  });
});

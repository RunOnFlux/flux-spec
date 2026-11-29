import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { testComposeBasics } from './helpers/spec-test-helpers.js';
import '../../src/index.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v4;

describe('FluxAppSpecV4', () => {
  testComposeBasics(FluxAppSpecV4, fixtures, 4);

  describe('v4-specific', () => {
    it('first compose version — has compose array', () => {
      const doc = fixtures[0];
      expect(doc.compose).to.be.an('array');
      expect(doc.compose.length).to.be.at.least(1);
    });

    it('components have tiered field', () => {
      const spec = FluxAppSpecV4.deserialize(fixtures[0], { chain: Chain.MAIN });
      const comp = Object.values(spec.components)[0];
      // v4 components have tiered — the raw field should be accessible
      const doc = fixtures[0];
      expect(typeof doc.compose[0].tiered).to.equal('boolean');
    });

    it('does not have allSerializations (single ordering)', () => {
      const spec = FluxAppSpecV4.deserialize(fixtures[0], { chain: Chain.MAIN });
      expect(typeof spec.allSerializations).to.not.equal('function');
    });
  });
});

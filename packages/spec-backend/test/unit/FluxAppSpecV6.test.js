import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { firstOf, testComposeBasics } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v6;

describe('FluxAppSpecV6', () => {
  testComposeBasics(FluxAppSpecV6, fixtures, 6);

  describe('v6-specific', () => {
    it('has expire field (block-based)', () => {
      const spec = FluxAppSpecV6.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.expire).to.be.a('number');
      expect(spec.expire).to.be.above(0);
    });

    it('does not have allSerializations (single ordering)', () => {
      const spec = FluxAppSpecV6.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(typeof Reflect.get(spec, 'allSerializations')).to.not.equal('function');
    });
  });
});

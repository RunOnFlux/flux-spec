import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { firstOf, testComposeBasics } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v5;

describe('FluxAppSpecV5', () => {
  testComposeBasics(FluxAppSpecV5, fixtures, 5);

  describe('v5-specific', () => {
    it('has contacts array', () => {
      const spec = FluxAppSpecV5.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.contacts).to.be.an('array');
    });

    it('has geolocation array', () => {
      const spec = FluxAppSpecV5.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.geolocation).to.be.an('array');
    });

    it('does not have allSerializations (single ordering)', () => {
      const spec = FluxAppSpecV5.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(typeof Reflect.get(spec, 'allSerializations')).to.not.equal('function');
    });
  });
});

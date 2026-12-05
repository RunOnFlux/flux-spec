import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { AppComponentV7 } from '../../src/component/AppComponentV7.js';
import { firstOf, present, testComposeBasics } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const fixtures = specs.v7;

describe('FluxAppSpecV7', () => {
  testComposeBasics(FluxAppSpecV7, fixtures, 7);

  describe('v7-specific fields', () => {
    it('has nodes array', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.nodes).to.be.an('array');
    });

    it('has staticip boolean', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.staticip).to.be.a('boolean');
    });

    it('components have repoauth → imageAuth', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const comp = firstOf(Object.values(spec.components));
      expect(comp.imageAuth).to.be.a('string');
    });
  });

  describe('allSerializations', () => {
    it('returns 2 serializations (repoauth/secrets swap)', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const serializations = spec.allSerializations();
      expect(serializations).to.have.length(2);
    });

    it('current ordering has repoauth before secrets', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const current = firstOf(spec.allSerializations());
      const keys = Object.keys(firstOf(current.compose));
      expect(keys.indexOf('repoauth')).to.be.lessThan(keys.indexOf('secrets'));
    });

    it('legacy ordering has secrets before repoauth', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const legacy = present(spec.allSerializations()[1]);
      const keys = Object.keys(firstOf(legacy.compose));
      expect(keys.indexOf('secrets')).to.be.lessThan(keys.indexOf('repoauth'));
    });

    it('answers with no components instead of crashing the signature check', () => {
      // allSerializations is how signature verification tries each historical
      // field ordering, and a verifier's contract is to answer. Built through
      // the constructor because the doors refuse an empty compose - which is
      // the point: the verifier must survive being handed one anyway, and a
      // test that could only reach it through a door would prove the door.
      const fields = {
        version: 7,
        name: 'nocomponents',
        description: '',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        contacts: [],
        geolocation: [],
        expire: 5_000,
        nodes: [],
        staticip: false,
      };
      // The fields allSerializations reads; it consults no other.
      const serializations = new FluxAppSpecV7(/** @type {import('../../src/spec/types.js').FluxAppSpecV7Fields} */ (fields), [], Chain.MAIN).allSerializations();
      expect(serializations).to.have.length(2);
      expect(firstOf(serializations).compose).to.deep.equal([]);
    });

    it('is refused without the chain its heights are positions on', () => {
      const fields = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN })._fields();
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      expect(() => new FluxAppSpecV7(fields, firstOf(fixtures).compose)).to.throw(/FluxAppSpecV7: a chain is required/);
    });

    it('reads the orderings off the component class, not through a component', () => {
      // The orderings are a constant of AppComponentV7, so the number of
      // components cannot change how many there are.
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.allSerializations()).to.have.length(
        AppComponentV7.componentFieldOrderings.length,
      );
    });

    it('both serializations have identical values', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      const [current, legacy] = spec.allSerializations();
      const cc = firstOf(present(current).compose);
      const lc = firstOf(present(legacy).compose);
      expect(cc.repoauth).to.equal(lc.repoauth);
      expect(cc.secrets).to.equal(lc.secrets);
      expect(cc.name).to.equal(lc.name);
      expect(cc.cpu).to.equal(lc.cpu);
    });
  });

  describe('getComponentSecrets', () => {
    it('returns empty array for spec with no secrets', () => {
      const spec = FluxAppSpecV7.deserialize(firstOf(fixtures), { chain: Chain.MAIN });
      expect(spec.getComponentSecrets()).to.deep.equal([]);
    });

    it('returns componentName + secrets for spec with secrets', () => {
      const fixtureWithSecrets = fixtures.find((f) => f.compose.some((c) => c.secrets));
      if (!fixtureWithSecrets) return;
      const spec = FluxAppSpecV7.deserialize(fixtureWithSecrets, { chain: Chain.MAIN });
      const result = spec.getComponentSecrets();
      expect(result).to.be.an('array').with.length.greaterThan(0);
      for (const entry of result) {
        expect(entry).to.have.property('componentName').that.is.a('string');
        expect(entry).to.have.property('secrets').that.is.a('string').and.not.empty;
      }
    });
  });

  describe('AppComponentV7', () => {
    it('componentFieldOrderings has 2 orderings', () => {
      expect(AppComponentV7.componentFieldOrderings).to.have.length(2);
      expect(firstOf(AppComponentV7.componentFieldOrderings)).to.deep.equal(['repoauth', 'secrets']);
      expect(present(AppComponentV7.componentFieldOrderings[1])).to.deep.equal(['secrets', 'repoauth']);
    });

    it('toOrdered produces correct key order for each ordering', () => {
      const doc = firstOf(firstOf(fixtures).compose);
      const comp = AppComponentV7.deserialize(doc);

      for (const tailFields of AppComponentV7.componentFieldOrderings) {
        const obj = comp.toOrdered(tailFields);
        const keys = Object.keys(obj);
        const tail = keys.slice(-2);
        expect(tail).to.deep.equal(tailFields);
      }
    });

    it('toCanonical uses first (current) ordering', () => {
      const doc = firstOf(firstOf(fixtures).compose);
      const comp = AppComponentV7.deserialize(doc);
      const canonical = comp.toCanonical();
      const keys = Object.keys(canonical);
      expect(keys.slice(-2)).to.deep.equal(['repoauth', 'secrets']);
    });
  });
});

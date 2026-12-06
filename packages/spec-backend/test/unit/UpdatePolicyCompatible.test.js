import assert from 'node:assert';
import { expect } from 'chai';
import { createRequire } from 'module';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { UpdatePolicy, FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { firstOf } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');

const stored = (/** @type {object} */ doc) => RegisteredSpec.deserialize(doc, { chain: Chain.MAIN }).spec;

/** A v9 spec with these components: name -> renamedFrom (null for none). */
/** @param {Record<string, ?string>} components */
function v9With(components) {
  /** @type {Record<string, object>} */
  const blobs = {};
  for (const [name, renamedFrom] of Object.entries(components)) {
    blobs[name] = {
      name, image: 'itzg/minecraft-server:latest', cpu: 1, memory: 2000, ...(renamedFrom === null ? {} : { renamedFrom }),
    };
  }
  return FluxAppSpecV9.fromSubmission({
    version: 9,
    name: 'minecraft',
    description: 'a v7 app moved to v9',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: blobs,
  }, { chain: Chain.MAIN });
}

/** The production v7 spec with its components renamed as given, in order. */
/** @param {...string} names */
function v7Renamed(...names) {
  const doc = structuredClone(firstOf(specs.v7));
  return stored({ ...doc, compose: names.map((name, i) => ({ ...firstOf(doc.compose), name, ports: firstOf(doc.compose).ports.map((p) => p + i) })) });
}

describe('UpdatePolicy.assertCompatible on production specs', () => {
  // A production v7 spec whose one component carries a capital: Minecraft.
  const v7 = () => stored(firstOf(specs.v7));

  before(function compileSchemasOnce() {
    this.timeout(30000);
    v9With({ minecraft: null });
  });

  it('holds the fixture this rests on: a v7 spec with one component named with a capital', () => {
    expect(v7().version).to.equal(7);
    const spec = v7();
    assert(spec instanceof FluxAppSpecV7);
    expect(spec.componentNames()).to.deep.equal(['Minecraft']);
  });

  it('refuses an update to an earlier version', () => {
    expect(() => UpdatePolicy.assertCompatible(stored(firstOf(specs.v8)), v7())).to.throw(/downgrade/);
  });

  it('refuses a v1-v3 update that changes the image', () => {
    const before = stored(firstOf(specs.v2));
    const after = stored({ ...firstOf(specs.v2), repotag: 'nginx:latest' });
    expect(() => UpdatePolicy.assertCompatible(before, after)).to.throw(/Cannot change image/);
  });

  describe('a v4-v7 update that stays on v4-v7', () => {
    it('is accepted keeping every component under its name', () => {
      expect(() => UpdatePolicy.assertCompatible(v7(), v7())).to.not.throw();
    });

    it('is refused renaming a component: a v4-v7 runtime cannot restructure an app', () => {
      expect(() => UpdatePolicy.assertCompatible(v7(), v7Renamed('Server'))).to.throw(/"Minecraft" not found/);
    });

    it('is refused changing how many components the app has', () => {
      expect(() => UpdatePolicy.assertCompatible(v7(), v7Renamed('Minecraft', 'Backup'))).to.throw(/component count/);
    });
  });

  describe('a v4-v7 app moving to v9', () => {
    it('may carry a component to its lower-case name by renamedFrom', () => {
      expect(() => UpdatePolicy.assertCompatible(v7(), v9With({ minecraft: 'Minecraft' }))).to.not.throw();
    });

    it('may rename, replace, add or remove components, as any update to v9 may', () => {
      for (const components of [{ minecraft: null }, { server: null }, { minecraft: 'Minecraft', backup: null }]) {
        expect(() => UpdatePolicy.assertCompatible(v7(), v9With(components)), JSON.stringify(components)).to.not.throw();
      }
    });
  });

  it('accepts any change of components from v8 on', () => {
    expect(() => UpdatePolicy.assertCompatible(stored(firstOf(specs.v8)), v9With({ server: null, backup: null }))).to.not.throw();
  });
});

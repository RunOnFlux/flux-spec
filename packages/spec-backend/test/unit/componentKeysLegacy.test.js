import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';
import { componentKeysFor, Chain, FluxAppSpecBase } from '@runonflux/flux-spec';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');

const IDENTITY = 'biksl5zyuklrcb5o5s5zlggmzjpb47fcri4kzqiye7z3woejvlf3q';
const HASH = '1'.repeat(64);

// A component that first appeared in a v1-v8 message is keyed by its name.
/** @type {Array<keyof typeof specs>} */
const VERSIONS = ['v2', 'v8'];

describe('componentKeysFor on a v1-v8 spec', () => {
  for (const version of VERSIONS) {
    it(`keys each component of a production ${version} spec by its name, whatever came before`, () => {
      const doc = specs[version][0];
      assert.exists(doc, `the corpus holds a ${version} spec`);
      const { spec } = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      assert.instanceOf(spec, FluxAppSpecBase, 'a cleartext production spec');
      const names = spec.componentNames();
      expect(names.length, 'the fixture declares components').to.be.greaterThan(0);
      const byName = Object.fromEntries(names.map((name) => [name, name]));
      for (const previous of [null, new Map([['other', 'c'.padEnd(53, 'a')]])]) {
        expect(Object.fromEntries(componentKeysFor(spec, { previous, appIdentity: IDENTITY, messageHash: HASH }))).to.deep.equal(byName);
      }
      expect(Object.fromEntries(componentKeysFor(spec, { previous: null })), 'nothing is minted, so nothing is needed to mint').to.deep.equal(byName);
    });
  }
});

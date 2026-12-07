import { expect } from 'chai';
import { createRequire } from 'module';
import { Chain, LegacyHttpRoute } from '@runonflux/flux-spec';
import { deserializeSpec } from '../../src/index.js';

const require = createRequire(import.meta.url);
const corpus = require('../../../spec/test/fixtures/production-specs.json');

/** @type {Array<keyof typeof corpus>} */
const VERSIONS = ['v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8'];

describe('a legacy component routes through LegacyHttpRoute', () => {
  for (const version of VERSIONS) {
    it(`${version}: each entry is a LegacyHttpRoute writing the four fields the spec states`, () => {
      let routes = 0;
      for (const doc of corpus[version]) {
        const spec = /** @type {{components?: Record<string, {loadBalancing?: Record<string, unknown>|null}>}} */ (
          deserializeSpec(doc, { chain: Chain.MAIN }));
        for (const component of Object.values(spec.components ?? {})) {
          for (const entry of Object.values(component.loadBalancing ?? {})) {
            expect(entry).to.be.instanceOf(LegacyHttpRoute);
            const canonical = /** @type {LegacyHttpRoute} */ (entry).toCanonical();
            expect(Object.keys(canonical)).to.deep.equal(['provider', 'mode', 'customDomains', 'managedCertificates']);
            routes += 1;
          }
        }
      }
      expect(routes, `no ${version} fixture routes a port`).to.be.greaterThan(0);
    });
  }
});

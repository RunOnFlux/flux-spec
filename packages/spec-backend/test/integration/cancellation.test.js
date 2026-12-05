import assert from 'node:assert';
import { expect } from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FluxAppSpecBase, Chain } from '@runonflux/flux-spec';
import { deserializeSpec } from '../../src/index.js';

// cancellation() over every spec on mainnet when the fixtures were fetched
// (`npm run fetch-fixtures`). The rules themselves are tested on a committed
// sample in test/unit/cancellation.test.js; this asks them of every spec.
//
// Runs only under FLUX_SPEC_INTEGRATION=1 (`npm run test:full`). Reaching the
// suite means the run was asked for, so a missing fixture is a failure, not a
// skip.

const specsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'all-specs.json');

if (process.env['FLUX_SPEC_INTEGRATION'] !== '1') {
  describe('cancellation() over every spec on chain (integration)', function () {
    it('gated behind FLUX_SPEC_INTEGRATION=1 — run via npm run test:full', function () {
      this.skip();
    });
  });
} else {
  const fixtureExists = fs.existsSync(specsPath);
  /** @type {Array<{version: number, name: string, expire?: number} & Record<string, unknown>>} */
  const specs = fixtureExists ? JSON.parse(fs.readFileSync(specsPath, 'utf8')) : [];
  /** @param {Record<string, unknown>} doc */
  const load = (doc) => deserializeSpec(doc, { chain: Chain.MAIN });

  describe('cancellation() over every spec on chain (integration)', () => {
    before(function () {
      if (!fixtureExists) {
        throw new Error('all-specs.json is absent, so NONE of this ran. Fetch it with: npm run fetch-fixtures');
      }
    });

    for (const version of [6, 7, 8]) {
      it(`v${version}: a new spec of the same version, identical but for an expire of 1 block, leaving the original unchanged`, () => {
        const docs = specs.filter((doc) => doc.version === version && load(doc) instanceof FluxAppSpecBase);
        expect(docs).to.not.be.empty;
        for (const doc of docs) {
          const spec = load(doc);
          assert(spec instanceof FluxAppSpecBase);
          const cancelled = spec.cancellation();
          expect(cancelled, doc.name).to.be.instanceOf(spec.constructor);
          expect(cancelled.toCanonical(), doc.name).to.deep.equal({ ...spec.toCanonical(), expire: 1 });
          expect(spec.expire, doc.name).to.equal(doc.expire);
        }
      });
    }

    for (const version of [2, 3, 4, 5]) {
      it(`v${version}: every spec refuses, naming its version`, () => {
        const docs = specs.filter((doc) => doc.version === version);
        for (const doc of docs) {
          const spec = load(doc);
          assert(spec instanceof FluxAppSpecBase);
          expect(() => spec.cancellation(), doc.name).to.throw(`A v${version} spec cannot express a cancellation`);
        }
      });
    }
  });
}

import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { UpdatePolicy } from '../../src/UpdatePolicy.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { Chain } from '../../src/Chain.js';

const require = createRequire(import.meta.url);
const fixtures = require('../fixtures/synthetic-v9-specs.json');

describe('FluxAppSpecV9 cancellation()', () => {
  for (const [name, doc] of Object.entries(fixtures)) {
    describe(name, () => {
      // Built inside each test, so a spec that fails to build fails the test
      // rather than the whole run.
      const subject = () => {
        const spec = FluxAppSpecV9.fromSubmission(structuredClone(doc), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
        return { spec, cancelled: spec.cancellation() };
      };

      it('is a new v9 spec with ttl 0', () => {
        const { spec, cancelled } = subject();
        assert.instanceOf(cancelled, FluxAppSpecV9);
        expect(cancelled).to.not.equal(spec);
        expect(cancelled.ttl).to.equal(0);
      });

      it('differs from the spec in its ttl only', () => {
        const { spec, cancelled } = subject();
        expect(cancelled.toCanonical()).to.deep.equal({ ...spec.toCanonical(), ttl: 0 });
      });

      it('leaves the spec it was asked of unchanged', () => {
        const { spec } = subject();
        expect(spec.toCanonical()).to.deep.equal(
          FluxAppSpecV9.fromSubmission(structuredClone(doc), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION }).toCanonical(),
        );
      });

      it('is what the network reads as a cancellation', () => {
        const { cancelled } = subject();
        expect(UpdatePolicy.isCancellation(cancelled)).to.equal(true);
        expect(cancelled.isExpired({ registeredAt: 1000, height: 1 }, { tipBlockTime: 1000, currentHeight: 1 }))
          .to.equal(true);
      });
    });
  }
});

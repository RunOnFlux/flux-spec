import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { validateSchema } from '../../src/schema.js';
import { CanonicalInvariantError } from '../../src/CanonicalInvariantError.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { Chain } from '../../src/Chain.js';

const require = createRequire(import.meta.url);
const fixtures = require('../fixtures/synthetic-v9-specs.json');

// ── Tests ─────────────────────────────────────────────────────────────────

describe('v9 schema split — submission and canonical invariants', () => {
  // The two schemas serve different purposes:
  //
  //   submission — lenient, what users type. Defaultable fields may be absent;
  //                withDefaults() populates them before construction.
  //
  //   canonical  — strict, every field always present, null = not set. This is
  //                what gets signed and hashed. Used as an invariant check
  //                inside fromSubmission() after withDefaults() runs.
  //
  // Two separate ingestion paths:
  //   FluxAppSpecV9.fromSubmission(sparse, { chain: Chain.MAIN })    — submission schema → withDefaults
  //   FluxAppSpecV9.fromCanonical(canonical, { chain: Chain.MAIN })  — canonical schema, no withDefaults

  describe('synthetic fixtures pass both schemas at the right stage', () => {
    for (const [name, blob] of Object.entries(fixtures)) {
      it(`${name}: sparse blob passes submission schema`, () => {
        const errors = validateSchema(blob, FluxAppSpecV9.submissionSchema);
        expect(errors, JSON.stringify(errors, null, 2)).to.deep.equal([]);
      });

      it(`${name}: fromSubmission output passes canonical schema (invariant)`, () => {
        const inst = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
        // toCanonical() is the full-fields view used by the invariant check;
        // serialize() is the sparse wire form and would legitimately omit
        // defaulted fields.
        const errors = validateSchema(inst.toCanonical(), FluxAppSpecV9.canonicalSchema);
        expect(errors, JSON.stringify(errors, null, 2)).to.deep.equal([]);
      });
    }
  });

  describe('roundtrip via fromCanonical', () => {
    for (const [name, blob] of Object.entries(fixtures)) {
      it(`${name}: canonical → fromCanonical → canonical is stable`, () => {
        const first = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
        const canonical1 = first.toCanonical();
        const second = FluxAppSpecV9.fromCanonical(canonical1, { chain: Chain.MAIN });
        expect(second.signingPayload()).to.equal(first.signingPayload());
      });
    }
  });

  describe('schema separation: relationship between submission and canonical', () => {
    // Submission is a strict SUPERSET of canonical:
    //   - Submission accepts both sparse (defaultable fields absent) and
    //     fully-filled (canonical) blobs
    //   - Canonical only accepts fully-filled blobs (every field present)
    //
    // This means canonical IS a valid submission — every canonical form can
    // be re-ingested via fromSubmission. The two paths exist for clarity:
    //   - fromSubmission: user-facing, runs withDefaults
    //   - fromCanonical:  internal/test, skips withDefaults
    //
    // The schemas distinguish themselves in the OPPOSITE direction: a sparse
    // submission with defaultable fields missing fails canonical validation.

    it('canonical form passes BOTH schemas (submission and canonical)', () => {
      const inst = FluxAppSpecV9.fromSubmission(fixtures.httpLoadBalanced, { chain: Chain.MAIN });
      const canonical = inst.toCanonical();
      const subErrors = validateSchema(canonical, FluxAppSpecV9.submissionSchema);
      const canErrors = validateSchema(canonical, FluxAppSpecV9.canonicalSchema);
      expect(subErrors).to.deep.equal([]);
      expect(canErrors).to.deep.equal([]);
    });

    it('sparse submission passes submission schema but fails canonical schema', () => {
      // The "minimal" fixture omits all defaultable fields
      const subErrors = validateSchema(fixtures.minimal, FluxAppSpecV9.submissionSchema);
      const canErrors = validateSchema(fixtures.minimal, FluxAppSpecV9.canonicalSchema);
      expect(subErrors).to.deep.equal([]);
      expect(canErrors.length).to.be.greaterThan(0);
    });
  });

  describe('canonical invariant catches bugs in withDefaults', () => {
    it('throws CANONICAL_INVARIANT_FAILED if toCanonical output is incomplete', () => {
      // Construct a buggy subclass whose toCanonical() drops a required
      // canonical field, then verify the invariant check catches it. The
      // invariant validates toCanonical() (the full-fields view), so the
      // buggy override must target that method.
      const Buggy = class extends FluxAppSpecV9 {
        /** @override */
        toCanonical() {
          const doc = super.toCanonical();
          // @ts-expect-error a version in plain JavaScript can drop a required canonical field
          delete doc.contacts;
          return doc;
        }
      };
      try {
        Buggy.fromSubmission(fixtures.httpLoadBalanced, { chain: Chain.MAIN });
        expect.fail('expected CanonicalInvariantError');
      } catch (e) {
        assert.instanceOf(e, CanonicalInvariantError);
      }
    });
  });

  describe('static getters', () => {
    it('exposes both schemas distinctly', () => {
      expect(FluxAppSpecV9.submissionSchema).to.be.an('object');
      expect(FluxAppSpecV9.canonicalSchema).to.be.an('object');
      expect(FluxAppSpecV9.submissionSchema).to.not.equal(FluxAppSpecV9.canonicalSchema);
      expect(FluxAppSpecV9.submissionSchema.$id).to.include('submission');
      expect(FluxAppSpecV9.canonicalSchema.$id).to.include('canonical');
    });

    it('validateSchema() uses submission schema', () => {
      const result = FluxAppSpecV9.validateSchema(fixtures.minimal);
      expect(result.valid).to.be.true;
    });

    it('validateCanonical() uses canonical schema', () => {
      // Sparse fixture should fail canonical (missing defaultable fields)
      const result = FluxAppSpecV9.validateCanonical(fixtures.minimal);
      expect(result.valid).to.be.false;
    });

    it('validateCanonical() accepts a canonical blob', () => {
      const inst = FluxAppSpecV9.fromSubmission(fixtures.minimal, { chain: Chain.MAIN });
      const result = FluxAppSpecV9.validateCanonical(inst.toCanonical());
      expect(result.valid).to.be.true;
    });
  });
});

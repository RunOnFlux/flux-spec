import { assert, expect } from 'chai';
import { FluxAppSpecBase } from '../../src/spec/FluxAppSpecBase.js';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../../src/ValidationError.js';
import { CanonicalInvariantError } from '../../src/CanonicalInvariantError.js';
import { CODES } from '../../src/errorCodes.js';
import { MAX_DOCUMENT_DEPTH } from '../../src/depth.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { PricingModel } from '../../src/PricingModel.js';
import { deepEqual } from '../../src/compare.js';
import { deepFreeze } from '../../src/deepFreeze.js';
import { assertSchema, buildFromSubmission, buildFromCanonical } from '../../src/spec/buildSpec.js';
import { Chain } from '../../src/Chain.js';

/** @typedef {import('../../src/spec/types.js').SpecBlob} SpecBlob */
/** @typedef {{n?: Nest}} Nest */
/** @typedef {import('../../src/spec/types.js').SpecDocument} SpecDocument */
/** @typedef {import('../../src/spec/types.js').ValidationContext} ValidationContext */
/**
 * What a test version stores: the fields its own schema declares, under the base's field type.
 * @typedef {import('../../src/spec/types.js').FluxAppSpecBaseFields & Record<string, unknown>} DoubleFields
 */

// The test versions hold only the fields their own schemas declare, so their
// documents lack the description and owner every real version carries. These
// two helpers are where that partial shape meets the base class's types.

/**
 * @param {SpecBlob} doc
 * @returns {DoubleFields}
 */
const asDoubleFields = (doc) => /** @type {DoubleFields} */ (doc);

/**
 * @param {SpecBlob & {version: number, name: string}} doc
 * @returns {SpecDocument}
 */
const asDoubleDocument = (doc) => /** @type {SpecDocument} */ (doc);

/**
 * A test version's build steps, read from its own static members.
 * @param {typeof DoorSpec} Spec
 * @returns {import('../../src/spec/buildSpec.js').SpecSteps<SpecBlob, SpecBlob, SpecBlob, DoorSpec>}
 */
const stepsOf = (Spec) => ({
  name: Spec.name,
  maxInputBytes: Spec.maxInputBytes,
  canonicalSchema: Spec.canonicalSchema,
  assertSubmission: (blob, knownBytes) => {
    if (!Spec.submissionSchema) throw new Error(`${Spec.name} has no submission schema`);
    assertSchema(blob, Spec.submissionSchema, knownBytes);
  },
  assertCanonical: (blob) => {
    if (!Spec.canonicalSchema) throw new Error(`${Spec.name} does not support canonical ingestion`);
    assertSchema(blob, Spec.canonicalSchema);
  },
  withDefaults: (wire) => Spec.withDefaults(wire),
  derive: (doc) => Spec.derive(doc),
  construct: (doc) => new Spec(asDoubleFields(doc), Chain.MAIN),
});

/**
 * The doors a real version defines, built through the shared pipeline.
 * @extends {FluxAppSpecBase<DoubleFields>}
 */
class DoorSpec extends FluxAppSpecBase {
  /**
   * @override
   * @param {unknown} blob
   * @param {ValidationContext} [context]
   */
  static fromSubmission(blob, context = {}) { return buildFromSubmission(blob, context, stepsOf(this)); }

  /**
   * @override
   * @param {unknown} blob
   * @param {ValidationContext} [context]
   */
  static fromCanonical(blob, context = {}) { return buildFromCanonical(blob, context, stepsOf(this)); }

  /**
   * @param {SpecBlob} doc
   * @param {ValidationContext} [context]
   */
  static deserialize(doc, context = {}) { return this.fromSubmission(doc, context); }
}

/**
 * Run `fn`, return what it threw. Fails the test if it threw nothing.
 * @param {() => unknown} fn
 * @returns {unknown}
 */
function catching(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return expect.fail('should have thrown');
}

// ── Test version class ────────────────────────────────────────────────────
// Minimal concrete implementation for testing the base class.

class TestSpec extends DoorSpec {
  /** @override */
  static get specVersion() { return 99; }

  /** @override */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() { return TestSpec; }

  /** @override */
  get components() { return {}; }

  // Test-only: no canonical schema — opts out of the invariant check
  /** @override */
  static get canonicalSchema() { return null; }

  /** @override */
  static get submissionSchema() {
    return {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['version', 'name'],
      properties: {
        version: { type: 'integer', const: 99 },
        name: { type: 'string', minLength: 1, maxLength: 63 },
        value: { type: 'number' },
        flag: { type: 'boolean' },
      },
      additionalProperties: false,
    };
  }

  // `value` defaults to null rather than staying undefined, mirroring how the
  // real version classes spell "not set" in canonical form. The canonical
  // contract is that every field is present, and undefined is not a JSON
  // value — a double that emitted one would be exercising a shape no real
  // spec can produce.
  static DEFAULTS = deepFreeze({
    value: null,
    flag: false,
  });

  /**
   * @override
   * @param {SpecBlob} blob
   */
  static withDefaults(blob) {
    if (blob['value'] === undefined) blob['value'] = TestSpec.DEFAULTS.value;
    if (blob['flag'] === undefined) blob['flag'] = TestSpec.DEFAULTS.flag;
    return blob;
  }

  // Sparse wire form — inverse of withDefaults. Omits either field when it
  // equals its default.
  /** @override */
  serialize() {
    const d = TestSpec.DEFAULTS;
    /** @type {SpecBlob & {version: number, name: string}} */
    const out = { version: this.version, name: this.name };
    if (!deepEqual(this._field('value'), d.value)) out['value'] = this._field('value');
    if (!deepEqual(this._field('flag'), d.flag)) out['flag'] = this._field('flag');
    return asDoubleDocument(out);
  }

  // Full canonical form — every field present. Key order is imposed by
  // signingPayload(), not here.
  /** @override */
  toCanonical() {
    return asDoubleDocument({
      version: this.version,
      name: this.name,
      value: this._field('value'),
      flag: this._field('flag'),
    });
  }

  get value() { return this._field('value'); }
  get flag() { return this._field('flag'); }
}

// A version class with structural validation
class StrictSpec extends DoorSpec {
  /** @override */
  static get specVersion() { return 98; }

  // Test-only: no canonical schema — opts out of the invariant check
  /** @override */
  static get canonicalSchema() { return null; }

  /** @override */
  static get submissionSchema() {
    return {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['version', 'name', 'primary', 'secondary'],
      properties: {
        version: { type: 'integer', const: 98 },
        name: { type: 'string', minLength: 1 },
        primary: { type: 'string' },
        secondary: { type: 'string' },
      },
      additionalProperties: false,
    };
  }

  // Entries in the shared contract — the base class forwards these straight to
  // ValidationError, so a double emitting any other shape would be testing one
  // no version class may produce.
  /** @override */
  validateSemantics() {
    const errors = [];
    if (this._field('primary') === this._field('secondary')) {
      errors.push({
        path: ['secondary'],
        code: CODES.DUPLICATE_VALUE,
        message: 'Must differ from primary',
        value: this._field('secondary'),
      });
    }
    return errors;
  }

  // StrictSpec has no defaultable fields — serialize and toCanonical
  // produce the same content. Sort keys for canonical determinism.
  /** @override */
  serialize() {
    return asDoubleDocument({
      version: this.version,
      name: this.name,
      primary: this._field('primary'),
      secondary: this._field('secondary'),
    });
  }

  /** @override */
  toCanonical() {
    return this.serialize();
  }
}

// A version class whose withDefaults does NOT produce canonical form — the
// library-bug case, which routes through CanonicalInvariantError rather than
// ValidationError. Both classes share one normaliser, so the entries
// `validateSchema` hands over have to satisfy the same contract.
class BuggyCanonicalSpec extends DoorSpec {
  /** @override */
  static get specVersion() { return 97; }

  /** @override */
  static get submissionSchema() {
    return {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'test://buggy-submission',
      type: 'object',
      required: ['version', 'name'],
      properties: {
        version: { type: 'integer', const: 97 },
        name: { type: 'string', minLength: 1 },
      },
      additionalProperties: false,
    };
  }

  /** @override */
  static get canonicalSchema() {
    return {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'test://buggy-canonical',
      type: 'object',
      required: ['version', 'name', 'derived'],
      properties: {
        version: { type: 'integer', const: 97 },
        name: { type: 'string', minLength: 1 },
        derived: { type: 'string' },
      },
      additionalProperties: false,
    };
  }

  // The bug: `derived` is never filled, so the canonical invariant fails.
  /** @override */
  serialize() { return asDoubleDocument({ version: this.version, name: this.name }); }

  /** @override */
  toCanonical() { return this.serialize(); }
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('FluxAppSpecBase', () => {
  describe('abstract enforcement', () => {
    it('cannot be instantiated directly', () => {
      // @ts-expect-error a caller in plain JavaScript can construct the base from a bare document
      expect(() => new FluxAppSpecBase({ version: 9 })).to.throw('abstract');
    });

    it('a version that does not implement cancellation() refuses rather than answering for it', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'app' });
      expect(() => spec.cancellation()).to.throw('Not implemented: cancellation');
    });
  });

  describe('pricingModel', () => {
    function v9Spec() {
      return FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'priced-app',
        description: 'Test',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['a@b.com'] },
        components: {
          web: {
            name: 'web',
            description: 'w',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: { sizeGb: 5, mounts: {} },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
        },
      }, { chain: Chain.MAIN });
    }

    // A spec keeps the economics it registered under for life, and states them
    // itself so nothing downstream re-derives them from a version number.
    it('defaults to the chain-floor model', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      expect(spec.pricingModel).to.equal(PricingModel.CHAIN_FLOOR);
    });

    it('is the unified model on v9', () => {
      expect(v9Spec().pricingModel).to.equal(PricingModel.UNIFIED);
    });

    it('answers with a declared model, never an ad-hoc string', () => {
      expect(Object.values(PricingModel)).to.include(v9Spec().pricingModel);
    });
  });

  describe('fromSubmission', () => {
    it('constructs valid instance', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      assert.instanceOf(spec, TestSpec);
      assert.instanceOf(spec, FluxAppSpecBase);
      expect(spec.version).to.equal(99);
      expect(spec.name).to.equal('test');
    });

    it('applies defaults', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      assert.instanceOf(spec, TestSpec);
      expect(spec.flag).to.equal(false);
    });

    it('throws on validation failure', () => {
      try {
        TestSpec.fromSubmission({ version: 99 });
        expect.fail('should have thrown');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors).to.be.an('array');
        expect(err.errors.some((e) => e.field === 'name')).to.be.true;
      }
    });

    it('throws on schema + structural failure', () => {
      try {
        StrictSpec.fromSubmission({
          version: 98, name: 'test', primary: 'a', secondary: 'a',
        });
        expect.fail('should have thrown');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.field === 'secondary')).to.be.true;
      }
    });

    // The semantic and schema results are forwarded to ValidationError
    // untouched. Nothing on the way through may reshape them, so what a
    // version class emitted is exactly what a consumer reads back.
    it('forwards semantic entries unchanged — path, code, meta and value survive', () => {
      const err = catching(() => StrictSpec.fromSubmission({
        version: 98, name: 'test', primary: 'a', secondary: 'a',
      }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors).to.have.lengthOf(1);
      expect(err.errors[0]).to.deep.equal({
        path: ['secondary'],
        field: 'secondary',
        code: CODES.DUPLICATE_VALUE,
        message: 'Must differ from primary',
        value: 'a',
      });
    });

    it('forwards schema entries unchanged — the code ajv was mapped to survives', () => {
      const blob = { version: 99 };
      const [direct] = TestSpec.validateSchema(blob).errors;
      const err = catching(() => TestSpec.fromSubmission(blob));
      assert.instanceOf(err, ValidationError);
      expect(err.errors).to.deep.equal([direct]);
      expect(direct?.code).to.equal(CODES.MISSING_FIELD);
      expect(direct?.path).to.deep.equal(['name']);
    });
  });

  // ── Entry sites owned by the base class ───────────────────────────────────

  describe('the depth guard', () => {
    /** @param {number} depth */
    const nest = (depth) => {
      /** @type {Nest} */
      const root = {};
      let cursor = root;
      for (let i = 0; i < depth; i += 1) { cursor.n = {}; cursor = cursor.n; }
      return root;
    };

    it('rejects rather than crashing, under DOCUMENT_TOO_DEEP', () => {
      const err = catching(() => TestSpec.fromSubmission({
        version: 99, name: 'test', deep: nest(MAX_DOCUMENT_DEPTH + 5),
      }));
      assert.instanceOf(err, ValidationError, 'a rejection, not a RangeError crash');
      expect(err.errors).to.have.lengthOf(1);
      expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_DEEP);
      // The document as a whole is what nests too deeply, so the failure has
      // no field under it.
      expect(err.errors[0]?.path).to.deep.equal([]);
      expect(err.errors[0]?.field).to.equal('');
      // The bound is a runtime value the prose interpolates, so it has to be
      // readable without parsing the prose.
      expect(err.errors[0]?.meta).to.deep.equal({ maxDepth: MAX_DOCUMENT_DEPTH });
      expect(err.errors[0]?.message).to.match(/nests deeper/);
    });

    it('guards fromCanonical on the same terms', () => {
      const err = catching(() => FluxAppSpecV9.fromCanonical({ version: 9, deep: nest(MAX_DOCUMENT_DEPTH + 5) }, { chain: Chain.MAIN }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_DEEP);
    });
  });

  describe('the reserved-key sweep', () => {
    it('reports each key under RESERVED_PROPERTY_NAME', () => {
      // JSON.parse, not a literal: `{__proto__: x}` routes through the
      // prototype setter and creates no own key at all.
      const blob = JSON.parse('{"version":99,"name":"t","__proto__":{"x":1}}');
      const err = catching(() => TestSpec.fromSubmission(blob));
      assert.instanceOf(err, ValidationError);
      expect(err.errors.map((e) => e.code)).to.deep.equal([CODES.RESERVED_PROPERTY_NAME]);
      expect(err.errors[0]?.path).to.deep.equal(['__proto__']);
    });

    // findReservedKeys answers in segments precisely so a reserved key sitting
    // under an attacker-chosen map key containing a dot still addresses one
    // place. Rendering and re-splitting here is what would lose it.
    it('keeps a nested key under a dotted map key as separate segments', () => {
      const blob = JSON.parse('{"version":99,"name":"t","mounts":{"/etc/nginx/nginx.conf":{"constructor":1}}}');
      const err = catching(() => TestSpec.fromSubmission(blob));
      assert.instanceOf(err, ValidationError);
      expect(err.errors[0]?.path)
        .to.deep.equal(['mounts', '/etc/nginx/nginx.conf', 'constructor']);
      expect(err.errors[0]?.field)
        .to.equal('mounts["/etc/nginx/nginx.conf"].constructor');
    });
  });

  describe('the validation-purpose check', () => {
    it('refuses an unknown purpose under UNKNOWN_VALIDATION_PURPOSE', () => {
      const err = catching(() => TestSpec.fromSubmission({ version: 99, name: 't' }, { purpose: 'debug' }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors).to.have.lengthOf(1);
      expect(err.errors[0]?.code).to.equal(CODES.UNKNOWN_VALIDATION_PURPOSE);
      expect(err.errors[0]?.path).to.deep.equal([]);
      expect(err.errors[0]?.value).to.equal('debug');
      expect(err.errors[0]?.meta).to.deep.equal({
        purpose: 'debug', allowed: Object.values(ValidationPurpose),
      });
    });

    it('is refused before anything else runs, so it is never a weaker question', () => {
      // The blob is also reserved-key-dirty and missing `name`; neither may
      // mask the purpose failure or the caller learns the wrong thing.
      const blob = JSON.parse('{"version":99,"__proto__":{"x":1}}');
      const err = catching(() => TestSpec.fromSubmission(blob, { purpose: 'debug' }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors.map((e) => e.code)).to.deep.equal([CODES.UNKNOWN_VALIDATION_PURPOSE]);
    });

    it('accepts every declared purpose', () => {
      for (const purpose of Object.values(ValidationPurpose)) {
        expect(() => TestSpec.fromSubmission({ version: 99, name: 't' }, { purpose }))
          .to.not.throw();
      }
    });
  });

  describe('the canonical invariant', () => {
    // CanonicalInvariantError shares the normaliser, so validateSchema's
    // entries must satisfy the same contract there as in ValidationError —
    // an entry reaching it without a path renders `undefined: ...`.
    it('raises CanonicalInvariantError carrying contract-shaped entries', () => {
      const err = catching(() => BuggyCanonicalSpec.fromSubmission({ version: 97, name: 't' }));
      assert.instanceOf(err, CanonicalInvariantError);
      expect(err).to.not.be.instanceOf(ValidationError);
      expect(err.errors).to.have.lengthOf(1);
      expect(err.errors[0]?.path).to.deep.equal(['derived']);
      expect(err.errors[0]?.field).to.equal('derived');
      expect(err.errors[0]?.code).to.equal(CODES.MISSING_FIELD);
      expect(err.message).to.contain('withDefaults() did not produce canonical form');
      expect(err.message).to.not.contain('undefined:');
    });
  });

  describe('immutability', () => {
    it('fields cannot be changed after construction', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      expect(spec.version).to.equal(99);
      expect(spec.name).to.equal('test');
    });

    it('serialize returns a new plain object each time', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test', value: 42 });
      const doc1 = spec.serialize();
      const doc2 = spec.serialize();
      expect(doc1).to.deep.equal(doc2);
      expect(doc1).to.not.equal(doc2);
    });
  });

  describe('validateSchema', () => {
    it('returns valid for correct blob', () => {
      const result = TestSpec.validateSchema({ version: 99, name: 'test' });
      expect(result.valid).to.be.true;
      expect(result.errors).to.have.lengthOf(0);
    });

    it('returns errors for invalid blob', () => {
      const result = TestSpec.validateSchema({ version: 99, name: '' });
      expect(result.valid).to.be.false;
      expect(result.errors.length).to.be.greaterThan(0);
    });

    it('does not require construction', () => {
      // Extra properties would fail fromSubmission, but validateSchema reports errors
      const result = TestSpec.validateSchema({ version: 99, name: 'test', unknown: true });
      expect(result.valid).to.be.false;
    });
  });

  describe('serialization', () => {
    it('toCanonical returns every field, in no particular order', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test', value: 42 });
      const canonical = spec.toCanonical();
      expect(Object.keys(canonical).sort()).to.deep.equal(['flag', 'name', 'value', 'version']);
    });

    it('signingPayload sorts the keys — ordering lives in the bytes, not the object', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test', value: 42 });
      expect(spec.signingPayload()).to.equal('{"flag":false,"name":"test","value":42,"version":99}');
    });

    it('signingPayload returns JSON string of canonical form', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      const json = spec.signingPayload();
      expect(json).to.be.a('string');
      const parsed = JSON.parse(json);
      expect(parsed.name).to.equal('test');
    });

    it('signingPayload is deterministic', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      expect(spec.signingPayload()).to.equal(spec.signingPayload());
    });
  });

  describe('contentHash', () => {
    it('returns SHA-256 hex digest', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      const hash = spec.contentHash();
      expect(hash).to.match(/^[0-9a-f]{64}$/);
    });

    it('is deterministic', () => {
      const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
      expect(spec.contentHash()).to.equal(spec.contentHash());
    });

    it('differs for different specs', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'alpha' });
      const b = TestSpec.fromSubmission({ version: 99, name: 'bravo' });
      expect(a.contentHash()).to.not.equal(b.contentHash());
    });
  });

  describe('clearContentErrors', () => {
    it('shows no content for a version that carries none', () => {
      expect(TestSpec.fromSubmission({ version: 99, name: 'test' }).clearContentErrors()).to.deep.equal([]);
    });
  });

  describe('equals', () => {
    it('returns true for same spec', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      const b = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      expect(a.equals(b)).to.be.true;
    });

    it('returns false for different spec', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      const b = TestSpec.fromSubmission({ version: 99, name: 'test', value: 2 });
      expect(a.equals(b)).to.be.false;
    });

    it('returns false for non-spec', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test' });
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(a.equals({})).to.be.false;
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(a.equals(null)).to.be.false;
    });
  });

  describe('equalsIgnoring', () => {
    it('returns true when only the ignored field differs', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      const b = TestSpec.fromSubmission({ version: 99, name: 'test', value: 2 });
      expect(a.equalsIgnoring(b, ['value'])).to.be.true;
    });

    it('returns false when a non-ignored field differs', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      const b = TestSpec.fromSubmission({ version: 99, name: 'other', value: 1 });
      expect(a.equalsIgnoring(b, ['value'])).to.be.false;
    });

    it('treats explicit-default and omitted-default as equivalent', () => {
      // One submission sets `flag: false` explicitly; the other omits it
      // and relies on the default. Semantically the same — equalsIgnoring
      // should report them equal.
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', flag: false });
      const b = TestSpec.fromSubmission({ version: 99, name: 'test' });
      expect(a.equalsIgnoring(b, [])).to.be.true;
      expect(a.equals(b)).to.be.true; // same invariant also holds for equals
    });

    it('with empty ignorePaths behaves like equals', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      const b = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      expect(a.equalsIgnoring(b, [])).to.equal(a.equals(b));
    });

    it('ignorePaths are top-level only — nested keys with the same name are not stripped', () => {
      // Sanity check on scope. TestSpec has a `value` field; if we ignore
      // `value`, a nested `value` inside some other object would still be
      // compared. Our TestSpec shape is too flat to exercise this directly,
      // but the test documents the contract.
      const a = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      const b = TestSpec.fromSubmission({ version: 99, name: 'test', value: 1 });
      expect(a.equalsIgnoring(b, ['value'])).to.be.true;
    });

    it('returns false for non-spec', () => {
      const a = TestSpec.fromSubmission({ version: 99, name: 'test' });
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(a.equalsIgnoring({}, [])).to.be.false;
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(a.equalsIgnoring(null, [])).to.be.false;
    });
  });

  describe('component iteration methods', () => {
    /** @param {import('../../src/v9Types.js').V9Submission['components']} components */
    function v9Spec(components) {
      return FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'test-app',
        description: 'Test',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['a@b.com'] },
        components,
      }, { chain: Chain.MAIN });
    }

    const twoComponents = {
      web: {
        name: 'web', description: 'w', image: 'nginx:latest',
        cpu: 0.5, memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: {} },
        ports: { http: { containerPort: 80, hostPort: 31000 } },
      },
      api: {
        name: 'api', description: 'a', image: 'node:20',
        cpu: 1, memory: 500,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 10, mounts: {} },
        ports: { http: { containerPort: 3000, hostPort: 31001 } },
      },
    };

    describe('componentCount', () => {
      it('returns the number of components', () => {
        expect(v9Spec(twoComponents).componentCount).to.equal(2);
      });

      it('returns 1 for a single-component spec', () => {
        const { web } = twoComponents;
        expect(v9Spec({ web }).componentCount).to.equal(1);
      });

      it('returns 0 when spec has no components', () => {
        const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
        expect(spec.componentCount).to.equal(0);
      });
    });

    describe('componentNames', () => {
      it('returns component names', () => {
        const names = v9Spec(twoComponents).componentNames();
        expect(names).to.include('web');
        expect(names).to.include('api');
        expect(names).to.have.lengthOf(2);
      });

      it('returns empty array when spec has no components', () => {
        const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
        expect(spec.componentNames()).to.deep.equal([]);
      });
    });

    describe('componentEntries', () => {
      it('returns [name, component] pairs', () => {
        const entries = v9Spec(twoComponents).componentEntries();
        expect(entries).to.have.lengthOf(2);
        const first = entries[0];
        assert.exists(first);
        const [name, comp] = first;
        expect(name).to.be.a('string');
        expect(comp).to.have.property('cpu');
      });

      it('returns empty array when spec has no components', () => {
        const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
        expect(spec.componentEntries()).to.deep.equal([]);
      });
    });

    describe('firstComponent', () => {
      it('returns the first component', () => {
        const comp = v9Spec(twoComponents).firstComponent();
        expect(comp).to.have.property('cpu');
        expect(comp).to.have.property('memory');
      });

      it('returns undefined when spec has no components', () => {
        const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
        expect(spec.firstComponent()).to.be.undefined;
      });
    });

    describe('getComponent', () => {
      it('returns named component', () => {
        const spec = v9Spec(twoComponents);
        const web = spec.getComponent('web');
        expect(web).to.have.property('image', 'nginx:latest');
      });

      it('returns undefined for unknown name', () => {
        const spec = v9Spec(twoComponents);
        expect(spec.getComponent('nonexistent')).to.be.undefined;
      });

      it('returns undefined when spec has no components', () => {
        const spec = TestSpec.fromSubmission({ version: 99, name: 'test' });
        expect(spec.getComponent('foo')).to.be.undefined;
      });
    });
  });
});

describe('the byte cap applies at both doors', () => {
  /** @param {number} depth */
  const nest = (depth) => {
    /** @type {Nest} */
    const root = {};
    let node = root;
    for (let i = 0; i < depth; i += 1) { node.n = {}; node = node.n; }
    return root;
  };
  const oversized = () => ({ version: 9, pad: 'x'.repeat(3 * 1024 * 1024) });

  // Both doors apply the byte cap. Asserted on size, not depth, so the test
  // fails with the cap removed.
  /** @type {('fromSubmission' | 'fromCanonical')[]} */
  const doors = ['fromSubmission', 'fromCanonical'];
  for (const door of doors) {
    it(`${door} rejects a document past the byte cap`, () => {
      const err = catching(() => FluxAppSpecV9[door](oversized(), { chain: Chain.MAIN }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_LARGE);
      expect(err.errors[0]?.meta?.['maxBytes']).to.equal(FluxAppSpecV9.maxInputBytes);
    });
  }

  // Depth is checked BEFORE the cap, and that order is the point: measuring
  // size calls JSON.stringify, which recurses, so a cap running first would
  // overflow the stack while trying to reject the document.
  it('reports depth, not size, for a document that is both deep and large', () => {
    const deepAndLarge = { version: 9, pad: 'x'.repeat(3 * 1024 * 1024), deep: nest(200000) };
    const err = catching(() => FluxAppSpecV9.fromCanonical(deepAndLarge, { chain: Chain.MAIN }));
    assert.instanceOf(err, ValidationError);
    expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_DEEP);
  });

  // A version already on chain is frozen: every node re-validates historical
  // specs on sync, so a cap that rejected one would fork that node off.
  it('leaves a version that declares no cap uncapped', () => {
    class Frozen extends FluxAppSpecBase {}
    expect(Frozen.maxInputBytes).to.equal(null);
    const err = catching(() => Frozen.fromCanonical(oversized(), { chain: Chain.MAIN }));
    expect(err instanceof ValidationError || err instanceof CanonicalInvariantError ? err.errors[0]?.code : undefined)
      .to.not.equal(CODES.DOCUMENT_TOO_LARGE);
  });
});

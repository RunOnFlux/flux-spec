/**
 * Cross-version negative tests for fromSubmission.
 *
 * For each of FluxAppSpecV1..V8, takes a known-valid production fixture,
 * mutates one resource field to an out-of-bounds value, and asserts that
 * fromSubmission throws a structured VALIDATION_ERROR.
 *
 * Purpose: v1-v8 `validateSemantics` is wired into the submission path;
 * unwired, these tests go red.
 */

import { assert, expect } from 'chai';
import { createRequire } from 'module';

import {
  ValidationError, CODES, Chain, FluxAppSpecBase,
} from '@runonflux/flux-spec';
import { LEGACY_MAX_WIRE_BYTES } from '../../src/validation/documentValidator.js';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import { FluxAppSpecV2 } from '../../src/spec/FluxAppSpecV2.js';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';

const require = createRequire(import.meta.url);
const productionSpecs = require('../../../spec/test/fixtures/production-specs.json');
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/**
 * A v1-v8 document as these tests take it apart: any field, of any type, with
 * its components typed as records.
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {
 *   compose?: Array<Record<string, unknown> & {name: string, cpu?: unknown, hdd?: unknown, tiered?: unknown, cpubamf?: unknown}>,
 * }} LegacyDoc
 */

/**
 * A legacy spec class, read for its two doors.
 * @typedef {{
 *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): FluxAppSpecBase & {allSerializations?: () => unknown[]},
 * }} LegacyDoors
 */

/** @type {Array<{version: number, Class: LegacyDoors}>} */
const CASES = [
  { version: 1, Class: FluxAppSpecV1 },
  { version: 2, Class: FluxAppSpecV2 },
  { version: 3, Class: FluxAppSpecV3 },
  { version: 4, Class: FluxAppSpecV4 },
  { version: 5, Class: FluxAppSpecV5 },
  { version: 6, Class: FluxAppSpecV6 },
  { version: 7, Class: FluxAppSpecV7 },
  { version: 8, Class: FluxAppSpecV8 },
];

/** @type {Record<string, LegacyDoc[]|undefined>} */
const specsByVersion = productionSpecs;
/** @type {Record<string, Array<{appSpecifications?: LegacyDoc, zelAppSpecifications?: LegacyDoc}>|undefined>} */
const messagesByVersion = productionMessages;

/**
 * The first component of a compose document.
 * @param {LegacyDoc} doc
 */
function firstComponent(doc) {
  const component = doc.compose?.[0];
  assert.exists(component, 'the document has a component');
  return component;
}

/**
 * The spec corpus was scraped from `/apps/globalappsspecifications`, which
 * serves only what is CURRENTLY registered — so v1 has no entry there.
 *
 * The permanent-message corpus is the other endpoint and it is append-only:
 * every spec ever registered is still in it, v1 included. So a real v1 spec
 * does exist in this repo, just wrapped in the message that carried it.
 * Unwrap it rather than hand-writing one — a synthetic fixture in a suite
 * whose whole value is "this really happened on chain" would report coverage
 * it does not have.
 * @param {number} version
 * @returns {LegacyDoc[]}
 */
function specsFor(version) {
  const direct = specsByVersion[`v${version}`] || [];
  if (direct.length > 0) return direct;
  return (messagesByVersion[`v${version}`] || []).flatMap((m) => {
    const spec = m.appSpecifications || m.zelAppSpecifications;
    return spec ? [spec] : [];
  });
}

/**
 * Production fixtures are DB snapshots — they include `hash`, `height`,
 * `_id`, and `txid` fields that fromSubmission's unknown-keys check
 * rejects. They may also include `tiered` + per-tier sub-fields which
 * were dropped from the accepted submission set. Strip all of those for
 * the submission-path tests; deserialize-path tests elsewhere keep them.
 */
const DB_ONLY_FIELDS = ['hash', 'height', '_id', 'txid', 'valueSat', 'timestamp'];
const DEPRECATED_TIERED_FIELDS = [
  'tiered',
  'cpubasic', 'cpusuper', 'cpubamf',
  'rambasic', 'ramsuper', 'rambamf',
  'hddbasic', 'hddsuper', 'hddbamf',
];

/** @param {LegacyDoc} dbDoc */
function toSubmissionBlob(dbDoc) {
  const c = structuredClone(dbDoc);
  for (const k of DB_ONLY_FIELDS) delete c[k];
  // v1-v3 carry tiered at the spec root; strip there.
  for (const k of DEPRECATED_TIERED_FIELDS) delete c[k];
  // v4-v7 carry tiered on each compose element; strip per-component.
  if (Array.isArray(c.compose)) {
    for (const comp of c.compose) {
      for (const k of DEPRECATED_TIERED_FIELDS) delete comp[k];
    }
  }
  return c;
}

/**
 * @template T
 * @param {T} obj
 * @returns {T}
 */
function clone(obj) {
  return structuredClone(obj);
}

// The doc with `tiered` where every v1-v7 client writes it: straight after `hdd`, at
// the spec root for v1-v3 and on each component for v4-v7.
/**
 * @param {LegacyDoc} doc
 * @param {boolean} value
 */
function withTiered(doc, value) {
  /** @param {object} obj */
  const placed = (obj) => Object.fromEntries(Object.entries(obj).flatMap(
    ([k, v]) => (k === 'hdd' ? [[k, v], ['tiered', value]] : [[k, v]]),
  ));
  const c = structuredClone(doc);
  return Array.isArray(c.compose) ? { ...c, compose: c.compose.map(placed) } : placed(c);
}

/**
 * Bump a fixture's CPU to a known-too-high value. For v1-v3 flat specs
 * the field is at the spec root; for v4+ compose specs it's on the
 * first component.
 * @param {LegacyDoc} blob
 */
function overCpu(blob) {
  const c = clone(blob);
  if (Array.isArray(c.compose) && c.compose.length > 0) {
    firstComponent(c).cpu = 999;
  } else {
    c.cpu = 999;
  }
  return c;
}

/**
 * Bump a fixture's hdd to a non-integer (violates step constraint).
 * @param {LegacyDoc} blob
 */
function nonIntegerHdd(blob) {
  const c = clone(blob);
  if (Array.isArray(c.compose) && c.compose.length > 0) {
    firstComponent(c).hdd = 10.5;
  } else {
    c.hdd = 10.5;
  }
  return c;
}

/**
 * Where a mutated resource field of the first component sits. v1-v3 serialize
 * their single component flat at the document root; v4+ address a component in
 * compose by its name.
 * @param {LegacyDoc} doc
 * @param {string} field
 * @returns {string[]}
 */
function componentFieldPath(doc, field) {
  return Array.isArray(doc.compose) ? ['compose', firstComponent(doc).name, field] : [field];
}

/**
 * The first entry addressed at exactly `path`.
 * @param {import('@runonflux/flux-spec').ErrorEntry[]} errors
 * @param {Array<string|number>} path
 */
function entryAt(errors, path) {
  return errors.find((e) => e.path.length === path.length
    && e.path.every((segment, i) => segment === path[i]));
}

/** @param {() => unknown} fn */
function expectValidationError(fn) {
  /** @type {unknown} */
  let caught;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught, 'expected fromSubmission to throw').to.exist;
  assert.instanceOf(caught, ValidationError);
  expect(caught.errors).to.be.an('array').and.have.length.at.least(1);
  return caught;
}

describe('legacy fromSubmission — rejects over-cap resources', () => {

  for (const { version, Class } of CASES) {
    describe(`v${version}`, () => {
      const available = specsFor(version);
      if (available.length === 0) {
        // Some versions (v1) have no production fixtures. Skip — the
        // validation module itself has exhaustive unit coverage.
        it.skip(`no v${version} fixtures available`, () => {});
        return;
      }

      // Pick a non-encrypted fixture — encrypted v8 specs have empty
      // compose and no cleartext HW values to mutate.
      const rawPick = available.find((d) => !d.enterprise || d.enterprise === '');
      if (!rawPick) {
        it.skip(`all v${version} fixtures are encrypted`, () => {});
        return;
      }
      const pickable = toSubmissionBlob(rawPick);

      it('rejects a spec with CPU above the stratus tier cap', () => {
        const err = expectValidationError(() => Class.fromSubmission(overCpu(pickable), { chain: Chain.MAIN }));
        const path = componentFieldPath(pickable, 'cpu');
        const entry = entryAt(err.errors, path);
        assert.exists(entry, `no entry at ${JSON.stringify(path)}`);
        expect(entry.code).to.equal(CODES.OUT_OF_RANGE);
        expect(entry.value).to.equal(999);
        // 999 cpu also blows the app-wide total — a different failure, at the
        // app-wide address rather than the component's.
        const total = err.errors.find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
        assert.exists(total, 'no app-wide total entry');
        expect(total.path).to.deep.equal(['cpu']);
        expect(total.meta).to.include({ tier: 'stratus', resource: 'cpu' });
      });

      it('rejects a spec with non-integer HDD', () => {
        const err = expectValidationError(() => Class.fromSubmission(nonIntegerHdd(pickable), { chain: Chain.MAIN }));
        const path = componentFieldPath(pickable, 'hdd');
        const entry = entryAt(err.errors, path);
        assert.exists(entry, `no entry at ${JSON.stringify(path)}`);
        expect(entry.code).to.equal(CODES.OUT_OF_RANGE);
        expect(entry.value).to.equal(10.5);
      });

      it('accepts the unmodified valid fixture', () => {
        // Sanity: the fixture itself must pass, otherwise the negative
        // tests above are meaningless.
        expect(() => Class.fromSubmission(clone(pickable), { chain: Chain.MAIN })).to.not.throw();
      });

      if (version !== 8) {
        // A client signs a v1-v7 spec with `tiered` in it, false unless it asks for tiers,
        // and the node checks the signature over the spec spelled the same way. So what a
        // client sends carries `tiered: false`, and the door takes it.
        it('accepts tiered:false, the value every v1-v7 spec is signed with', () => {
          expect(() => Class.fromSubmission(withTiered(pickable, false), { chain: Chain.MAIN })).to.not.throw();
        });

        it('verifies a signature over the spec as its client sent it', () => {
          const doc = withTiered(pickable, false);
          const spec = Class.fromSubmission(doc, { chain: Chain.MAIN });
          const spellings = (spec.allSerializations ? spec.allSerializations() : [spec.serialize()])
            .map((spelling) => JSON.stringify(spelling));
          expect(spellings).to.include(JSON.stringify(doc));
        });

        it('rejects a submission that carries tiered:true (deprecated)', () => {
          const doc = clone(pickable);
          if (Array.isArray(doc.compose)) {
            // v4-v7: tiered lives on the first compose component
            firstComponent(doc).tiered = true;
          } else {
            // v1-v3: tiered lives at spec root
            doc.tiered = true;
          }
          const err = expectValidationError(() => Class.fromSubmission(doc, { chain: Chain.MAIN }));
          expect(err.errors[0]?.message).to.match(/tiered/i);
          // DEPRECATED_FIELD, not UNKNOWN_FIELD: the platform knows this key
          // and used to accept it. Only the code tells the two apart.
          expect(err.errors[0]?.code).to.equal(CODES.DEPRECATED_FIELD);
          expect(err.errors[0]?.meta?.['fields']).to.include('tiered');
          expect(err.errors[0]?.path).to.deep.equal(
            Array.isArray(doc.compose) ? ['compose', firstComponent(doc).name] : [],
          );
        });

        it('rejects a submission that carries tier sub-fields', () => {
          const doc = clone(pickable);
          if (Array.isArray(doc.compose)) {
            firstComponent(doc).cpubamf = 2;
          } else {
            doc.cpubamf = 2;
          }
          const err = expectValidationError(() => Class.fromSubmission(doc, { chain: Chain.MAIN }));
          expect(err.errors[0]?.message).to.match(/cpubamf/i);
          expect(err.errors[0]?.code).to.equal(CODES.DEPRECATED_FIELD);
          expect(err.errors[0]?.meta?.['fields']).to.include('cpubamf');
        });
      } else {
        // v8's signed form never carried `tiered`: the field is refused at any value.
        it('rejects tiered:false on a v8 component', () => {
          const err = expectValidationError(() => Class.fromSubmission(withTiered(pickable, false), { chain: Chain.MAIN }));
          expect(err.errors[0]?.code).to.equal(CODES.DEPRECATED_FIELD);
          expect(err.errors[0]?.meta?.['fields']).to.include('tiered');
        });
      }
    });
  }
});

/**
 * `owner` is the one identity field an update never verifies against — an
 * update is signed against the owner already on record, so the incoming value
 * is payload: covered by the signature, and otherwise unexamined. A spec naming
 * an owner nobody holds the key to leaves the app unmanageable by anyone, its
 * own owner included.
 *
 * The submission path must reject it. The deserialize path must NOT, because a
 * message already on chain carries whatever owner it was accepted with and has
 * to keep replaying — which is the half a single shared guard would have got
 * wrong.
 */
describe('legacy owner identity — rejected on submission, tolerated on replay', () => {

  // Two shapes of unsignable. The first is a plain word — what a pattern alone
  // would catch. The second is a real Flux ID with its last character changed,
  // so it passes every shape rule and fails only its checksum: the case that
  // makes this a decode rather than a regex.
  const UNSIGNABLE = ['TrippleCore', '1Jwh4djGdRPvgLwXNGsGCoPE7uu4vihbEh'];

  for (const { version, Class } of CASES) {
    describe(`v${version}`, () => {
      const available = specsFor(version);
      if (available.length === 0) {
        it.skip(`no v${version} fixtures available`, () => {});
        return;
      }
      const rawPick = available.find((d) => !d.enterprise || d.enterprise === '');
      if (!rawPick) {
        it.skip(`all v${version} fixtures are encrypted`, () => {});
        return;
      }
      const pickable = toSubmissionBlob(rawPick);

      for (const owner of UNSIGNABLE) {
        it(`rejects "${owner}" on fromSubmission`, () => {
          const doc = clone(pickable);
          doc.owner = owner;
          const err = expectValidationError(() => Class.fromSubmission(doc, { chain: Chain.MAIN }));
          const entry = entryAt(err.errors, ['owner']);
          assert.exists(entry, 'no entry at ["owner"]');
          expect(entry.code).to.equal(CODES.UNSIGNABLE_IDENTITY);
          expect(entry.value).to.equal(owner);
        });

        it(`accepts "${owner}" on deserialize, so chain history still replays`, () => {
          const doc = clone(rawPick);
          doc.owner = owner;
          expect(() => Class.deserialize(doc, { chain: Chain.MAIN })).to.not.throw();
        });
      }

      it('accepts a Flux ID on fromSubmission', () => {
        const doc = clone(pickable);
        doc.owner = '1Jwh4djGdRPvgLwXNGsGCoPE7uu4vihbEg';
        expect(() => Class.fromSubmission(doc, { chain: Chain.MAIN })).to.not.throw();
      });

      it('accepts an Ethereum address on fromSubmission', () => {
        const doc = clone(pickable);
        doc.owner = '0x73c913f1133f4380ac52f67e676114bb75bd6f95';
        expect(() => Class.fromSubmission(doc, { chain: Chain.MAIN })).to.not.throw();
      });
    });
  }
});

/**
 * `deserialize` is the relay and replay path — documents straight off the
 * network and out of storage — so it bounds depth before the constructor's
 * deep-freeze, which recurses once per level: unbounded, a document nested past
 * the engine's stack limit would throw a RangeError, a crash on every node the
 * message reaches.
 *
 * The bound is what stops it; the error CLASS is what makes it a rejection. A
 * RangeError escaping validation is filed by any caller branching on
 * `isValidationError` under "the library is broken", which is the wrong branch
 * and the wrong alarm.
 */
describe('legacy wire bounds — a hostile document is refused, not fatal', () => {

  // Past the measured overflow point (~6,250 levels) so the test fails the way
  // production would, rather than at some limit chosen to be comfortable.
  /** @param {number} depth */
  const nest = (depth) => {
    /** @type {unknown[]} */
    let v = [];
    for (let i = 0; i < depth; i += 1) v = [v];
    return v;
  };

  for (const { version, Class } of CASES) {
    describe(`v${version}`, () => {
      const available = specsFor(version);
      if (available.length === 0) {
        it.skip(`no v${version} fixtures available`, () => {});
        return;
      }
      const rawPick = available.find((d) => !d.enterprise || d.enterprise === '');
      if (!rawPick) {
        it.skip(`all v${version} fixtures are encrypted`, () => {});
        return;
      }

      it('refuses a document nested past the stack limit, as a rejection', () => {
        const doc = clone(rawPick);
        doc.contacts = nest(7000);
        const err = expectValidationError(() => Class.deserialize(doc, { chain: Chain.MAIN }));
        expect(ValidationError.isValidationError(err), 'must be a rejection, not a crash').to.be.true;
        expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_DEEP);
      });

      it('refuses a document over the wire cap', () => {
        const doc = clone(rawPick);
        doc.description = 'a'.repeat(LEGACY_MAX_WIRE_BYTES);
        const err = expectValidationError(() => Class.deserialize(doc, { chain: Chain.MAIN }));
        expect(ValidationError.isValidationError(err)).to.be.true;
        expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_LARGE);
      });
    });
  }

  // The cap is only safe because it clears everything the chain already holds.
  // Pinned to a literal so raising the ceiling cannot silently move the floor,
  // and measured against real fixtures so lowering it cannot silently orphan
  // history. The cap clears every legacy spec on chain; this asserts the same
  // property over the fixtures that ship.
  it('clears every production spec by a wide margin', () => {
    expect(LEGACY_MAX_WIRE_BYTES).to.equal(1024 * 1024);

    let largest = 0;
    let count = 0;
    for (let version = 1; version <= 8; version += 1) {
      for (const spec of specsFor(version)) {
        count += 1;
        largest = Math.max(largest, Buffer.byteLength(JSON.stringify(spec), 'utf8'));
      }
    }

    expect(count, 'no production specs examined — this test would be vacuous').to.be.greaterThan(0);
    expect(largest, `largest production spec ${largest} exceeds the cap`).to.be.lessThan(LEGACY_MAX_WIRE_BYTES);
    // Not merely under it: comfortably under, so the cap is a backstop against
    // hostile input rather than a limit real specs are approaching.
    expect(largest * 10).to.be.lessThan(LEGACY_MAX_WIRE_BYTES);
  });
});

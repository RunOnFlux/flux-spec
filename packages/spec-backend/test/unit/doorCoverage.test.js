/**
 * Door coverage — every intake door, against every perimeter guard.
 *
 * A guard that exists but is not wired to a door is indistinguishable, from
 * outside, from a door that needs no guard. This file is the mapping of which
 * door runs which guard, executable, so that absence is never silent.
 *
 * The five properties that keep it accurate:
 *
 *   - **Doors discover themselves.** Nothing here lists them. The suite walks
 *     both packages' exports for classes carrying a static `deserialize`,
 *     `fromSubmission` or `fromCanonical`. A version class is
 *     under test the moment it is exported.
 *
 *   - **An unclassified door fails.** Every discovered door must appear in
 *     COVERED or in EXEMPT, and EXEMPT entries carry a reason. A door in
 *     neither is a red test naming it, never a silent skip.
 *
 *   - **A stale baseline fails.** Each covered door is first driven with a
 *     valid document and must accept it. Without that, a baseline that stopped
 *     being valid would turn every probe below it into a rejection for the
 *     wrong reason, and the suite would pass while measuring nothing.
 *
 *   - **Probes assert the specific refusal code.** `to.throw()` is satisfied by
 *     any rejection: a v5 door refuses an oversized v9 document with
 *     UNKNOWN_FIELD, which says nothing about whether the size guard ran.
 *
 *   - **KNOWN_GAPS assert the gap still exists.** Each entry names a door that
 *     does not run a guard, and the suite fails if it starts running it. So the
 *     list cannot go stale after a fix, and it can only shrink.
 *
 * Baselines are derived rather than written down: production messages for v1-v8,
 * the committed synthetic and sealed fixtures for v9, and — where a submission
 * door is stricter than the wire — the class's OWN `deprecatedKeys` set strips
 * what it no longer accepts, so the baseline tracks the class.
 *
 * Scope: this covers the library's doors. Which doors a consumer calls, and in
 * what order, is FluxOS `tests/unit/specDoorOrder.test.js`.
 */
import { assert, expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import * as flux from '@runonflux/flux-spec';
import * as backend from '../../src/index.js';

const require = createRequire(import.meta.url);
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');
const syntheticV9 = require('../../../spec/test/fixtures/synthetic-v9-specs.json');
const sealedV9Specs = require('../fixtures/sealed-v9-specs.json');
const sealedV9Events = require('../fixtures/sealed-v9-events.json');
const ingressSealVectors = require('../fixtures/ingress-seal-vectors.json');

/**
 * A production message as the baselines read it.
 * @typedef {{appSpecifications?: import('@runonflux/flux-spec').SpecBlob, hash: string, height: number, txid: string, valueSat: number}} ProductionMessage
 */
/** @type {Record<string, ProductionMessage[]|undefined>} */
const messagesByVersion = productionMessages;

/**
 * A v1-v8 class, read for what the baselines ask of it.
 * @typedef {{
 *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 *   deprecatedKeys?: Iterable<string>,
 *   deprecatedComponentKeys?: Iterable<string>,
 * }} LegacyClass
 */
/** @type {Array<[number, LegacyClass]>} */
const LEGACY_CLASS_ENTRIES = [
  [1, backend.FluxAppSpecV1], [2, backend.FluxAppSpecV2], [3, backend.FluxAppSpecV3], [4, backend.FluxAppSpecV4],
  [5, backend.FluxAppSpecV5], [6, backend.FluxAppSpecV6], [7, backend.FluxAppSpecV7], [8, backend.FluxAppSpecV8],
];
const LEGACY_CLASSES = new Map(LEGACY_CLASS_ENTRIES);

/** @param {number} version */
function legacyClass(version) {
  const Cls = LEGACY_CLASSES.get(version);
  assert.exists(Cls, `FluxAppSpecV${version} is exported`);
  return Cls;
}

const DOOR_NAMES = ['deserialize', 'fromSubmission', 'fromCanonical', 'fromPrivateSubmission'];

// Larger than every cap in the library: legacy 1,048,576, v9 2,097,152,
// encrypted 2,797,227. Built once — three megabytes per probe per door adds up.
const OVERSIZE = 'A'.repeat(3 * 1024 * 1024);

// MAX_DOCUMENT_DEPTH is 32. A hundred is over it and costs nothing; the stack
// overflow an unguarded door actually suffers needs ~60,000 and is not worth
// paying for on every run — an unguarded door ACCEPTS this one, which is the
// signal we assert on.
/** @typedef {{n?: Nest}} Nest */
function deepValue() {
  /** @type {Nest} */
  const root = {};
  let cursor = root;
  for (let i = 0; i < 100; i += 1) { cursor.n = {}; cursor = cursor.n; }
  return root;
}

/**
 * @template T
 * @param {T} doc
 * @returns {T}
 */
const clone = (doc) => JSON.parse(JSON.stringify(doc));

// ── Discovery ────────────────────────────────────────────────────────────────

/**
 * An exported class's static intake method.
 * @typedef {{key: string, cls: Function, name: string, door: string, pkg: string}} Door
 */

function discoverDoors() {
  /** @type {Map<string, Door>} */
  const found = new Map();
  /** @type {Array<[string, Record<string, unknown>]>} */
  const modules = [['spec', flux], ['spec-backend', backend]];
  for (const [pkg, mod] of modules) {
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value !== 'function' || !value.prototype) continue;
      for (const door of DOOR_NAMES) {
        if (typeof Reflect.get(value, door) !== 'function') continue;
        const key = `${name}.${door}`;
        if (!found.has(key)) found.set(key, { key, cls: value, name, door, pkg });
      }
    }
  }
  return found;
}

// ── Baselines ────────────────────────────────────────────────────────────────

/**
 * The first production message for a version whose spec the wire door accepts.
 * @param {number} version
 */
function productionSpec(version) {
  const Cls = legacyClass(version);
  for (const message of messagesByVersion[`v${version}`] || []) {
    const doc = message.appSpecifications;
    if (!doc) continue;
    try { Cls.deserialize(clone(doc), { chain: Chain.MAIN }); return doc; } catch { /* try the next */ }
  }
  return null;
}

/**
 * A cleartext production message for a version.
 *
 * `enterprise` is excluded as well as requiring `compose`: some v8 messages
 * carry both, and `SealedSpecV8.matchesWire` keys on `enterprise` alone, so
 * such a baseline routes to the encrypted door and measures the wrong one.
 * @param {number} version
 */
function productionMessage(version) {
  for (const message of messagesByVersion[`v${version}`] || []) {
    const doc = message.appSpecifications;
    if (doc && doc.compose && typeof doc.enterprise !== 'string') return message;
  }
  return null;
}

/**
 * A submission-shaped document for a legacy version.
 *
 * A production document is a valid WIRE document and deliberately not a valid
 * SUBMISSION: `fromSubmission` rejects fields the chain still carries. Rather
 * than write a second fixture that drifts, strip exactly what the class itself
 * declares it no longer accepts.
 * @param {number} version
 */
function submissionSpec(version) {
  const Cls = legacyClass(version);
  // Stripping the deprecated keys is not enough to make every wire document a
  // submission — the mount grammar is held at this door too, and the chain
  // carries documents that do not meet it. Take the first message the door
  // actually accepts rather than the first that deserializes, or the baseline
  // is refused for a reason none of the probes below is about.
  for (const message of messagesByVersion[`v${version}`] || []) {
    const doc = message.appSpecifications;
    if (!doc) continue;
    const out = clone(doc);
    for (const key of Cls.deprecatedKeys || []) delete out[key];
    for (const component of Array.isArray(out.compose) ? out.compose : []) {
      for (const key of Cls.deprecatedComponentKeys || []) delete component[key];
    }
    // A wire document may carry `enterprise` as a boolean; a registration
    // states it as the empty string.
    if ('enterprise' in out && typeof out.enterprise !== 'string') out.enterprise = '';
    try { Cls.fromSubmission(clone(out), { chain: Chain.MAIN }); return out; } catch { /* try the next */ }
  }
  return null;
}

const sealedSpec = () => Object.values(sealedV9Specs)[0];
const sealedEvent = () => Object.values(sealedV9Events)[0];

/**
 * COVERED — for each door: how to build a valid input, and where to put bulk,
 * depth and a reserved key so the probe lands somewhere the door accepts.
 *
 * `padInside` is a path to a field the door KEEPS. `padOutside` is a field the
 * door strips or ignores. A guard that measures the document rather than what
 * survives its own filter refuses both; one that measures the filtered copy
 * refuses only the first, which is what separates the two probes.
 *
 * @typedef {{build: () => object|null|undefined, padInside: Array<string|number>, padOutside: Array<string|number>}} Coverage
 */
/** @type {Record<string, Coverage>} */
const COVERED = {};

for (let version = 1; version <= 8; version += 1) {
  const flat = version <= 3;
  const inside = flat ? ['enviromentParameters'] : ['compose', 0, 'environmentParameters'];
  COVERED[`FluxAppSpecV${version}.deserialize`] = {
    build: () => productionSpec(version), padInside: inside, padOutside: ['__notASpecField'],
  };
  COVERED[`FluxAppSpecV${version}.fromSubmission`] = {
    build: () => submissionSpec(version), padInside: inside, padOutside: ['__notASpecField'],
  };
}

COVERED['FluxAppSpecV9.deserialize'] = {
  build: () => syntheticV9.minimal, padInside: ['contacts', 'email'], padOutside: ['__notASpecField'],
};
COVERED['FluxAppSpecV9.fromSubmission'] = {
  build: () => syntheticV9.minimal, padInside: ['contacts', 'email'], padOutside: ['__notASpecField'],
};
COVERED['FluxAppSpecV9.fromPrivateSubmission'] = {
  build: () => syntheticV9.minimal, padInside: ['contacts', 'email'], padOutside: ['__notASpecField'],
};
// The private door takes a v8 document as its owner wrote it, with no `enterprise`.
COVERED['FluxAppSpecV8.fromPrivateSubmission'] = {
  build: () => {
    const doc = submissionSpec(8);
    if (doc === null) return null;
    const { enterprise, ...document } = doc;
    return document;
  },
  padInside: ['compose', 0, 'environmentParameters'],
  padOutside: ['__notASpecField'],
};
COVERED['FluxAppSpecV9.fromCanonical'] = {
  build: () => flux.FluxAppSpecV9.fromSubmission(clone(syntheticV9.minimal), { chain: Chain.MAIN }).toCanonical(),
  padInside: ['contacts', 'email'],
  padOutside: ['__notASpecField'],
};
COVERED['SealedSpecV9.deserialize'] = {
  build: () => sealedSpec(), padInside: ['description'], padOutside: ['__notASpecField'],
};
COVERED['SealedSpecV8.deserialize'] = {
  build: () => {
    const message = productionMessages.v8.find((m) => m.appSpecifications
      && typeof m.appSpecifications.enterprise === 'string');
    return message ? message.appSpecifications : null;
  },
  padInside: ['enterprise'],
  padOutside: ['__notASpecField'],
};
// The first sealed production document the registration door accepts: the chain
// carries sealed documents this door refuses (an unknown key, an unsignable
// owner), and a baseline refused for those reasons proves nothing below.
COVERED['SealedSpecV8.fromSubmission'] = {
  build: () => {
    for (const message of productionMessages.v8) {
      const doc = message.appSpecifications;
      if (!doc || typeof doc.enterprise !== 'string') continue;
      try { backend.SealedSpecV8.fromSubmission(clone(doc), { chain: Chain.MAIN }); return doc; } catch { /* try the next */ }
    }
    return null;
  },
  padInside: ['enterprise'],
  padOutside: ['__notASpecField'],
};
// The attestation a peer sends carries its own bounds, so it is probed like every
// other wire form.
COVERED['IngressAttestation.deserialize'] = {
  build: () => ({
    hash: 'a'.repeat(64),
    observedAt: 1_700_000_000_000,
    node: `04${'b'.repeat(128)}`,
    sealed: clone(ingressSealVectors.envelopes[0]?.sealed),
    signature: `H${'c'.repeat(87)}`,
  }),
  padInside: ['hash'],
  padOutside: ['__notAnAttestationField'],
};
COVERED['SignedAppEvent.deserialize'] = {
  build: () => sealedEvent(), padInside: ['signature'], padOutside: ['__notAnEventField'],
};
COVERED['ConfirmedAppEvent.deserialize'] = {
  build: () => ({ ...clone(sealedEvent()), height: 100, valueSat: 1, registeredAt: 1 }),
  padInside: ['signature'],
  padOutside: ['__notAnEventField'],
};
COVERED['SignedAppEventLegacy.deserialize'] = {
  build: () => {
    const message = productionMessage(8);
    if (!message) return null;
    const { txid, height, valueSat, ...signed } = clone(message);
    return signed;
  },
  padInside: ['signature'],
  padOutside: ['__notAnEventField'],
};
COVERED['ConfirmedAppEventLegacy.deserialize'] = {
  build: () => productionMessage(8), padInside: ['signature'], padOutside: ['__notAnEventField'],
};
COVERED['RegisteredSpec.deserialize'] = {
  build: () => {
    const message = productionMessage(8);
    return message ? { ...clone(message.appSpecifications), hash: message.hash, height: message.height } : null;
  },
  padInside: ['compose', 0, 'environmentParameters'],
  padOutside: ['__notASpecField'],
};
// The node's record of a hosted instance: the registered record's stored
// form plus the record's own fields, which it takes off before the spec sees it.
COVERED['HostedInstance.deserialize'] = {
  build: () => {
    const message = productionMessage(8);
    return message ? {
      ...clone(message.appSpecifications), hash: message.hash, height: message.height, replica: null, owed: null,
    } : null;
  },
  padInside: ['compose', 0, 'environmentParameters'],
  padOutside: ['__notASpecField'],
};

/**
 * EXEMPT — doors that are not perimeter doors, each with the reason. Adding to
 * this list is a deliberate act visible in a diff; a door in neither list fails.
 * @type {Record<string, string>}
 */
const EXEMPT = {
  'FluxAppSpecBase.fromSubmission': 'abstract base — each version provides it',
  'FluxAppSpecBase.fromCanonical': 'abstract base — as above',
  'FluxAppSpecBase.fromPrivateSubmission': 'abstract base — each version with a private form provides it',
  'LegacySpecBase.fromSubmission': 'abstract v1-v8 base — each version provides it',
  'LegacySpecBase.fromCanonical': 'abstract v1-v8 base — as above',
  'LegacySpecBase.fromPrivateSubmission': 'abstract v1-v8 base — v8 provides it',
  'AppComponentV4.deserialize': 'component-level, reached only from inside a spec door that has already run the guards',
  'AppComponentV5.deserialize': 'component-level, as above',
  'AppComponentV6.deserialize': 'component-level, as above',
  'AppComponentV7.deserialize': 'component-level, as above',
  'AppComponentV8.deserialize': 'component-level, as above',
  'InstanceResources.deserialize': 'the node\'s own record of what it created for a hosted instance: written and read by this node alone, never a document that crossed the network',
  'AppDecision.deserialize': 'the node\'s own decision on a paid message: made by decideName on this node and read back from its own store, never a document that crossed the network',
  'AppMessage.deserialize': 'the app-messages collection\'s own stored form: contents enter it through an event door once a route has verified them, and the record builds its event through that door again on read',
  'StoredContentManifest.deserialize': 'the content-manifests collection\'s own stored form: a manifest enters it only after the gossip door opened it and the manifest validator accepted it, and the record hands the stored body back as it was kept',
};
for (let version = 1; version <= 8; version += 1) {
  EXEMPT[`FluxAppSpecV${version}.fromCanonical`] = 'the class refuses this door explicitly — legacy versions have no canonical form';
}
for (let version = 1; version <= 7; version += 1) {
  EXEMPT[`FluxAppSpecV${version}.fromPrivateSubmission`] = 'the version has no private form: the door refuses every document before reading it';
}

/**
 * KNOWN_GAPS — each entry names a door that does not raise the named guard's
 * error. The suite asserts they still do not, so fixing one without removing
 * its entry turns the suite red. This list may only shrink.
 */
/** @type {Record<string, string>} */
const KNOWN_GAPS = {};
/**
 * @param {string} door
 * @param {string} probe
 * @param {string} reason
 */
const gap = (door, probe, reason) => { KNOWN_GAPS[`${door}|${probe}`] = reason; };


// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * @param {object} doc
 * @param {Array<string|number>} path
 * @param {unknown} value
 * @returns {boolean} false when the path runs out before its last key
 */
function setAt(doc, path, value) {
  /** @type {unknown} */
  let cursor = doc;
  for (const key of path.slice(0, -1)) {
    const next = typeof cursor === 'object' && cursor !== null ? Reflect.get(cursor, key) : undefined;
    if (next === undefined || next === null) return false;
    cursor = next;
  }
  if (typeof cursor !== 'object' || cursor === null) throw new TypeError(`no object at ${path.slice(0, -1).join('.')}`);
  Reflect.set(cursor, path[path.length - 1] ?? '', value);
  return true;
}

/**
 * Drive a door and reduce the outcome to a comparable code.
 * @param {Door} entry
 * @param {unknown} doc
 */
function outcome(entry, doc) {
  /** @type {unknown} */
  const door = Reflect.get(entry.cls, entry.door);
  if (typeof door !== 'function') throw new TypeError(`${entry.key} is not a function`);
  try {
    door.call(entry.cls, doc, { chain: Chain.MAIN });
    return 'ACCEPTED';
  } catch (error) {
    const errors = typeof error === 'object' && error !== null ? Reflect.get(error, 'errors') : undefined;
    if (Array.isArray(errors) && errors.length) return errors[0].code;
    if (error instanceof Error) return `${error.constructor.name}: ${String(error.message).slice(0, 60)}`;
    return `${typeof error}: ${String(error).slice(0, 60)}`;
  }
}

/** @type {Record<string, string>} */
const GUARD_CODES = {
  'oversize-inside': 'DOCUMENT_TOO_LARGE',
  'oversize-outside': 'DOCUMENT_TOO_LARGE',
  deep: 'DOCUMENT_TOO_DEEP',
  'deep-outside': 'DOCUMENT_TOO_DEEP',
  reserved: 'RESERVED_PROPERTY_NAME',
};

/**
 * @param {Coverage} spec
 * @param {string} probe
 */
function buildProbe(spec, probe) {
  const doc = clone(spec.build());
  assert.exists(doc, 'a baseline document to probe');
  if (probe === 'oversize-inside') return setAt(doc, spec.padInside, [OVERSIZE]) ? doc : null;
  if (probe === 'oversize-outside') return setAt(doc, spec.padOutside, OVERSIZE) ? doc : null;
  if (probe === 'deep') return setAt(doc, spec.padInside, [deepValue()]) ? doc : null;
  if (probe === 'deep-outside') return setAt(doc, spec.padOutside, deepValue()) ? doc : null;
  if (probe === 'reserved') { Reflect.set(doc, 'constructor', 'x'); return doc; }
  return null;
}

// ── The suite ────────────────────────────────────────────────────────────────

describe('door coverage — every intake door against every perimeter guard', () => {
  const doors = discoverDoors();

  it('classifies every discovered door as covered or exempt', () => {
    const unclassified = [...doors.keys()]
      .filter((key) => !(key in COVERED) && !(key in EXEMPT))
      .sort();
    expect(unclassified, `${unclassified.length} intake door(s) are in neither COVERED nor EXEMPT. `
      + 'A new door is not guarded until this file says which guards it must run. '
      + 'Add it to COVERED with a baseline, or to EXEMPT with a reason.').to.deep.equal([]);
  });

  it('finds every door named in COVERED and EXEMPT — no stale entries', () => {
    const named = [...Object.keys(COVERED), ...Object.keys(EXEMPT)].sort();
    const missing = named.filter((key) => !doors.has(key));
    expect(missing, 'these doors are listed here but no longer exist — delete the entries').to.deep.equal([]);
  });

  it('discovers the whole export surface, not a handful', () => {
    // Guards against a discovery that silently narrows — an import shape change
    // that leaves a few classes visible would otherwise pass every probe below.
    expect(doors.size).to.be.greaterThan(30);
  });

  for (const [key, spec] of Object.entries(COVERED)) {
    describe(key, () => {
      const entry = () => doors.get(key);

      it('accepts its baseline document', function baselineValid() {
        const door = entry();
        if (!door) return this.skip();
        const doc = spec.build();
        expect(doc, `no baseline document could be built for ${key} — the fixture it is `
          + 'derived from has changed shape').to.not.equal(null);
        expect(outcome(door, clone(doc)), `the baseline for ${key} is no longer valid, so every `
          + 'probe below would reject for the wrong reason and prove nothing').to.equal('ACCEPTED');
      });

      for (const [probe, expected] of Object.entries(GUARD_CODES)) {
        const gapKey = `${key}|${probe}`;
        const isKnownGap = gapKey in KNOWN_GAPS;

        it(`${isKnownGap ? '[known gap] ' : ''}${probe} → ${expected}`, function probeDoor() {
          const door = entry();
          if (!door) return this.skip();
          const doc = buildProbe(spec, probe);
          if (doc === null) return this.skip();
          const got = outcome(door, doc);

          if (isKnownGap) {
            expect(got, `${key} now refuses the ${probe} probe with ${expected}. That is the fix `
              + `for: ${KNOWN_GAPS[gapKey]}. Delete this entry from KNOWN_GAPS.`).to.not.equal(expected);
            return;
          }
          expect(got, `${key} must refuse the ${probe} probe with ${expected}, and answered `
            + `${got} instead. A door that does not run a guard is indistinguishable from one `
            + 'that needs no guard, so the absence has to be asserted.').to.equal(expected);
        });
      }
    });
  }
});

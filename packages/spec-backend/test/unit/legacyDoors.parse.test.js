/**
 * Every v1-v8 door parses before it builds: a field a constructor reads with
 * the wrong type is refused at both doors, and nothing is built from it.
 */

import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  ValidationError, CODES, Chain, FluxAppSpecBase,
} from '@runonflux/flux-spec';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import { FluxAppSpecV2 } from '../../src/spec/FluxAppSpecV2.js';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';

const require = createRequire(import.meta.url);
const productionSpecs = require('../../../spec/test/fixtures/production-specs.json');
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/**
 * A v1-v8 document as these tests take it apart: any field, of any type, with
 * the name and the components a test reads typed.
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {
 *   name: string,
 *   compose?: Array<Record<string, unknown> & {name: string, description?: unknown, cpu?: unknown, ram?: unknown, hdd?: unknown}>,
 * }} LegacyDoc
 */

/**
 * A legacy spec class, read for its two doors.
 * @typedef {{
 *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): FluxAppSpecBase,
 *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 * }} LegacyDoors
 */

/** @type {Array<[number, LegacyDoors]>} */
const CLASS_ENTRIES = [
  [1, FluxAppSpecV1], [2, FluxAppSpecV2], [3, FluxAppSpecV3], [4, FluxAppSpecV4],
  [5, FluxAppSpecV5], [6, FluxAppSpecV6], [7, FluxAppSpecV7], [8, FluxAppSpecV8],
];
const CLASSES = new Map(CLASS_ENTRIES);

/** @param {number} version */
function classFor(version) {
  const Class = CLASSES.get(version);
  assert.exists(Class, `a class for v${version}`);
  return Class;
}
const DB_ONLY_FIELDS = ['hash', 'height', '_id', 'txid', 'valueSat', 'timestamp'];
const TIER_FIELDS = ['tiered', 'cpubasic', 'cpusuper', 'cpubamf', 'rambasic', 'ramsuper', 'rambamf', 'hddbasic', 'hddsuper', 'hddbamf'];
const context = { chain: Chain.MAIN };

/** @type {Record<string, LegacyDoc[]|undefined>} */
const specsByVersion = productionSpecs;
/** @type {Record<string, Array<{appSpecifications?: LegacyDoc, zelAppSpecifications?: LegacyDoc}>|undefined>} */
const messagesByVersion = productionMessages;

/**
 * The production documents of a version; v1 is only in the message corpus.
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
 * A stored document as a submission: no storage fields, no deprecated tier fields.
 * @param {LegacyDoc} doc
 */
function asSubmission(doc) {
  const c = structuredClone(doc);
  for (const k of [...DB_ONLY_FIELDS, ...TIER_FIELDS]) delete c[k];
  for (const comp of c.compose ?? []) for (const k of TIER_FIELDS) delete comp[k];
  return c;
}

/**
 * A production document both doors accept, cloned.
 * @param {number} version
 * @returns {LegacyDoc}
 */
function fixture(version) {
  const Class = classFor(version);
  const doc = specsFor(version).find((d) => {
    try {
      Class.deserialize(structuredClone(d), context);
      Class.fromSubmission(asSubmission(d), context);
      return true;
    } catch { return false; }
  });
  assert.exists(doc, `no v${version} fixture passes both doors`);
  return structuredClone(doc);
}

/**
 * The single entry `fn` threw.
 * @param {() => unknown} fn
 * @returns {import('@runonflux/flux-spec').ErrorEntry}
 */
function refusal(fn) {
  /** @type {unknown} */
  let caught;
  try { fn(); } catch (err) { caught = err; }
  assert.instanceOf(caught, ValidationError, 'expected a refusal');
  const [entry] = caught.errors;
  assert.exists(entry);
  return entry;
}

describe('v1-v8 doors parse before they build', () => {
  for (const version of [1, 2, 3]) {
    it(`v${version}: both doors refuse an environment entry that is not a string`, () => {
      const Class = classFor(version);
      const doc = fixture(version);
      doc.enviromentParameters = [5];
      for (const door of [() => Class.deserialize(structuredClone(doc), context), () => Class.fromSubmission(asSubmission(doc), context)]) {
        const entry = refusal(door);
        expect(entry.code).to.equal(CODES.WRONG_TYPE);
        expect(entry.path).to.deep.equal(['enviromentParameters', 0]);
      }
    });
  }

  it('v1: both doors refuse a port pair that is not two numbers, the numeric text the network converts included', () => {
    const doc = fixture(1);
    /** @type {Array<[string, unknown, string]>} */
    const cases = [
      ['port', String(doc.port), CODES.WRONG_TYPE],
      ['containerPort', String(doc.containerPort), CODES.WRONG_TYPE],
      ['port', null, CODES.MISSING_FIELD],
      ['containerPort', undefined, CODES.MISSING_FIELD],
    ];
    for (const [field, value, code] of cases) {
      const bad = { ...doc, [field]: value };
      for (const door of [() => FluxAppSpecV1.deserialize(structuredClone(bad), context), () => FluxAppSpecV1.fromSubmission(asSubmission(bad), context)]) {
        const entry = refusal(door);
        expect(entry.code, `${field}: ${value}`).to.equal(code);
        expect(entry.path).to.deep.equal([field]);
      }
    }
  });

  it('v1 reads only its own port pair: port lists in a stored document are not its ports', () => {
    const doc = fixture(1);
    const spec = FluxAppSpecV1.deserialize({ ...doc, ports: ['31000', '31000'], containerPorts: ['80', '80'] }, context);
    const component = spec.components[doc.name];
    assert.exists(component);
    expect(Object.keys(component.ports)).to.deep.equal([`tcp_${doc.port}`, `udp_${doc.port}`]);
  });

  for (const version of [2, 3]) {
    it(`v${version} reads only its own port lists: a port pair in a stored document is not its port`, () => {
      const Class = classFor(version);
      const doc = fixture(version);
      const expected = Class.deserialize(structuredClone(doc), context).components[doc.name]?.ports;
      const spec = Class.deserialize({ ...structuredClone(doc), port: {}, containerPort: 'x' }, context);
      expect(spec.components[doc.name]?.ports).to.deep.equal(expected);
    });
  }

  for (const version of [1, 2, 3, 4, 5, 6, 7]) {
    it(`v${version}: the stored door refuses a tiered container that leaves out a tier value`, () => {
      const Class = classFor(version);
      const doc = fixture(version);
      const container = version <= 3 ? doc : doc.compose?.[0];
      assert.exists(container);
      Object.assign(container, {
        tiered: true,
        cpubasic: container.cpu, cpusuper: container.cpu, cpubamf: container.cpu,
        rambasic: container.ram, ramsuper: container.ram, rambamf: container.ram,
        hddbasic: container.hdd, hddsuper: container.hdd,
      });
      const entry = refusal(() => Class.deserialize(structuredClone(doc), context));
      expect(entry.code).to.equal(CODES.MISSING_FIELD);
      expect(entry.path).to.deep.equal(version <= 3 ? ['hddbamf'] : ['compose', container.name, 'hddbamf']);
    });
  }

  it('v8: both doors refuse a datacenter that is not a boolean', () => {
    const doc = fixture(8);
    /** @type {Array<[unknown, string]>} */
    const cases = [['yes', CODES.WRONG_TYPE], [1, CODES.WRONG_TYPE], [null, CODES.WRONG_TYPE]];
    for (const [value, code] of cases) {
      const bad = { ...doc, datacenter: value };
      for (const door of [() => FluxAppSpecV8.deserialize(structuredClone(bad), context), () => FluxAppSpecV8.fromSubmission(asSubmission(bad), context)]) {
        const entry = refusal(door);
        expect(entry.code, String(value)).to.equal(code);
        expect(entry.path).to.deep.equal(['datacenter']);
      }
    }
    expect(FluxAppSpecV8.deserialize({ ...structuredClone(doc), datacenter: true }, context).datacenter).to.equal(true);
  });

  it('v8: the stored door reads the clear-text marker as false or the empty string, as signed, and nothing else', () => {
    const doc = fixture(8);
    for (const marker of [false, '']) {
      expect(FluxAppSpecV8.deserialize({ ...structuredClone(doc), enterprise: marker }, context).serialize().enterprise).to.equal(marker);
    }
    /** @type {Array<[unknown, string]>} */
    const cases = [[true, CODES.WRONG_TYPE], [0, CODES.WRONG_TYPE], [{}, CODES.WRONG_TYPE], [null, CODES.MISSING_FIELD]];
    for (const [value, code] of cases) {
      const entry = refusal(() => FluxAppSpecV8.deserialize({ ...structuredClone(doc), enterprise: value }, context));
      expect(entry.code, String(value)).to.equal(code);
      expect(entry.path).to.deep.equal(['enterprise']);
    }
  });

  it('v8: a sealed spec refuses a datacenter that is not a boolean', () => {
    const sealed = productionSpecs.v8.find((d) => typeof d.enterprise === 'string' && d.enterprise.length > 0);
    assert.exists(sealed, 'the corpus holds a sealed v8 spec');
    expect(SealedSpecV8.deserialize(structuredClone(sealed), context)).to.be.an.instanceOf(SealedSpecV8);
    const entry = refusal(() => SealedSpecV8.deserialize({ ...structuredClone(sealed), datacenter: 'yes' }, context));
    expect(entry.code).to.equal(CODES.WRONG_TYPE);
    expect(entry.path).to.deep.equal(['datacenter']);
  });

  for (const version of [4, 5, 6, 7, 8]) {
    it(`v${version}: both doors refuse a component description that is not a string`, () => {
      const Class = classFor(version);
      const doc = fixture(version);
      const [component] = doc.compose ?? [];
      assert.exists(component);
      component.description = 5;
      for (const door of [() => Class.deserialize(structuredClone(doc), context), () => Class.fromSubmission(asSubmission(doc), context)]) {
        const entry = refusal(door);
        expect(entry.code).to.equal(CODES.WRONG_TYPE);
        expect(entry.path).to.deep.equal(['compose', component.name, 'description']);
      }
    });
  }
});

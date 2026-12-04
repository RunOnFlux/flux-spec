/**
 * Every v1-v8 door parses before it builds: a field a constructor reads with
 * the wrong type is refused at both doors, and nothing is built from it.
 */

import { expect } from 'chai';
import { createRequire } from 'module';
import { ValidationError, CODES, Chain } from '@runonflux/flux-spec';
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

const CLASSES = {
  1: FluxAppSpecV1, 2: FluxAppSpecV2, 3: FluxAppSpecV3, 4: FluxAppSpecV4,
  5: FluxAppSpecV5, 6: FluxAppSpecV6, 7: FluxAppSpecV7, 8: FluxAppSpecV8,
};
const DB_ONLY_FIELDS = ['hash', 'height', '_id', 'txid', 'valueSat', 'timestamp'];
const TIER_FIELDS = ['tiered', 'cpubasic', 'cpusuper', 'cpubamf', 'rambasic', 'ramsuper', 'rambamf', 'hddbasic', 'hddsuper', 'hddbamf'];
const context = { chain: Chain.MAIN };

/** The production documents of a version; v1 is only in the message corpus. */
function specsFor(version) {
  const direct = productionSpecs[`v${version}`] || [];
  if (direct.length > 0) return direct;
  return (productionMessages[`v${version}`] || [])
    .map((m) => m.appSpecifications || m.zelAppSpecifications)
    .filter(Boolean);
}

/** A stored document as a submission: no storage fields, no deprecated tier fields. */
function asSubmission(doc) {
  const c = structuredClone(doc);
  for (const k of [...DB_ONLY_FIELDS, ...TIER_FIELDS]) delete c[k];
  for (const comp of c.compose ?? []) for (const k of TIER_FIELDS) delete comp[k];
  return c;
}

/** A production document both doors accept, cloned. */
function fixture(version) {
  const Class = CLASSES[version];
  const doc = specsFor(version).find((d) => {
    try {
      Class.deserialize(structuredClone(d), context);
      Class.fromSubmission(asSubmission(d), context);
      return true;
    } catch { return false; }
  });
  expect(doc, `no v${version} fixture passes both doors`).to.exist;
  return structuredClone(doc);
}

/** The single entry `fn` threw. */
function refusal(fn) {
  let caught;
  try { fn(); } catch (err) { caught = err; }
  expect(caught, 'expected a refusal').to.be.instanceOf(ValidationError);
  return caught.errors[0];
}

describe('v1-v8 doors parse before they build', () => {
  for (const version of [1, 2, 3]) {
    it(`v${version}: both doors refuse an environment entry that is not a string`, () => {
      const Class = CLASSES[version];
      const doc = fixture(version);
      doc.enviromentParameters = [5];
      for (const door of [() => Class.deserialize(structuredClone(doc), context), () => Class.fromSubmission(asSubmission(doc), context)]) {
        const entry = refusal(door);
        expect(entry.code).to.equal(CODES.WRONG_TYPE);
        expect(entry.path).to.deep.equal(['enviromentParameters', 0]);
      }
    });
  }

  for (const version of [4, 5, 6, 7, 8]) {
    it(`v${version}: both doors refuse a component description that is not a string`, () => {
      const Class = CLASSES[version];
      const doc = fixture(version);
      doc.compose[0].description = 5;
      for (const door of [() => Class.deserialize(structuredClone(doc), context), () => Class.fromSubmission(asSubmission(doc), context)]) {
        const entry = refusal(door);
        expect(entry.code).to.equal(CODES.WRONG_TYPE);
        expect(entry.path).to.deep.equal(['compose', doc.compose[0].name, 'description']);
      }
    });
  }
});

/**
 * The v1-v8 parsers: every field a constructor reads has the type its stored
 * shape states, or the document is refused before anything is built.
 */

import { expect } from 'chai';
import { createRequire } from 'module';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { parseFlatDocument, parseComposeDocument } from '../../src/validation/legacyDocument.js';
import { TIERED_STILL_SIGNED } from '../../src/validation/documentValidator.js';

const require = createRequire(import.meta.url);
const productionSpecs = require('../../../spec/test/fixtures/production-specs.json');
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/** The production documents of a version; v1 is only in the message corpus. */
function specsFor(version) {
  const direct = productionSpecs[`v${version}`] || [];
  if (direct.length > 0) return direct;
  return (productionMessages[`v${version}`] || [])
    .map((m) => m.appSpecifications || m.zelAppSpecifications)
    .filter(Boolean);
}

const COMPOSE_CLASSES = {
  4: FluxAppSpecV4, 5: FluxAppSpecV5, 6: FluxAppSpecV6, 7: FluxAppSpecV7, 8: FluxAppSpecV8,
};
const TIER_FIELDS = ['cpubasic', 'cpusuper', 'cpubamf', 'rambasic', 'ramsuper', 'rambamf', 'hddbasic', 'hddsuper', 'hddbamf'];

/** The storage door's key rules for a compose version. */
const storedKeys = (version) => ({ known: COMPOSE_CLASSES[version].knownComponentKeys });

/** A production document of `version` the parser accepts, cloned. */
function composeFixture(version) {
  const doc = specsFor(version).find((d) => {
    try { parseComposeDocument(structuredClone(d), version, storedKeys(version)); return true; } catch { return false; }
  });
  expect(doc, `no v${version} fixture parses`).to.exist;
  return structuredClone(doc);
}

/** @returns {object} the single entry `fn` threw */
function refusal(fn) {
  let caught;
  try { fn(); } catch (err) { caught = err; }
  expect(caught, 'expected a refusal').to.be.instanceOf(ValidationError);
  expect(caught.errors).to.have.length(1);
  return caught.errors[0];
}

describe('parseComposeDocument', () => {
  const STRING_FIELDS = { 4: ['description', 'containerData'], 7: ['description', 'containerData', 'repoauth', 'secrets'], 8: ['description', 'containerData', 'repoauth'] };
  const stringFieldsOf = (v) => STRING_FIELDS[v] ?? STRING_FIELDS[4];
  const LIST_FIELDS = ['environmentParameters', 'commands', 'domains'];

  for (const version of [4, 5, 6, 7, 8]) {
    describe(`v${version}`, () => {
      it('accepts a production document', () => {
        const doc = composeFixture(version);
        expect(() => parseComposeDocument(doc, version, storedKeys(version))).to.not.throw();
      });

      for (const field of stringFieldsOf(version)) {
        it(`refuses a component ${field} that is not a string`, () => {
          const doc = composeFixture(version);
          const { name } = doc.compose[0];
          doc.compose[0][field] = 5;
          const entry = refusal(() => parseComposeDocument(doc, version, storedKeys(version)));
          expect(entry.code).to.equal(CODES.WRONG_TYPE);
          expect(entry.path).to.deep.equal(['compose', name, field]);
        });

        it(`takes a null component ${field} as absent`, () => {
          const doc = composeFixture(version);
          doc.compose[0][field] = null;
          expect(() => parseComposeDocument(doc, version, storedKeys(version))).to.not.throw();
        });
      }

      for (const field of LIST_FIELDS) {
        it(`refuses a component ${field} entry that is not a string, at its index`, () => {
          const doc = composeFixture(version);
          const { name } = doc.compose[0];
          doc.compose[0][field] = ['', 5];
          const entry = refusal(() => parseComposeDocument(doc, version, storedKeys(version)));
          expect(entry.code).to.equal(CODES.WRONG_TYPE);
          expect(entry.path).to.deep.equal(['compose', name, field, 1]);
        });
      }

      it('keeps environment and command entries out of the refusal', () => {
        for (const field of ['environmentParameters', 'commands']) {
          const doc = composeFixture(version);
          doc.compose[0][field] = [{ secret: 'x' }];
          const entry = refusal(() => parseComposeDocument(doc, version, storedKeys(version)));
          expect(entry).to.not.have.property('value');
        }
      });

      if (version <= 7) {
        it('refuses a tiered that is not a boolean', () => {
          const doc = composeFixture(version);
          doc.compose[0].tiered = 'yes';
          const entry = refusal(() => parseComposeDocument(doc, version, storedKeys(version)));
          expect(entry.code).to.equal(CODES.WRONG_TYPE);
          expect(entry.path).to.deep.equal(['compose', doc.compose[0].name, 'tiered']);
        });

        for (const field of TIER_FIELDS) {
          it(`refuses a ${field} that is not a number, null included`, () => {
            for (const value of ['2', null]) {
              const doc = composeFixture(version);
              doc.compose[0][field] = value;
              const entry = refusal(() => parseComposeDocument(doc, version, storedKeys(version)));
              expect(entry.code).to.equal(CODES.WRONG_TYPE);
              expect(entry.path).to.deep.equal(['compose', doc.compose[0].name, field]);
            }
          });
        }

        it('reports a deprecated key on a submission as deprecated, before its type', () => {
          const doc = composeFixture(version);
          doc.compose[0].tiered = 'yes';
          const keys = { ...storedKeys(version), deprecated: COMPOSE_CLASSES[version].deprecatedComponentKeys, stillSigned: TIERED_STILL_SIGNED };
          expect(refusal(() => parseComposeDocument(doc, version, keys)).code).to.equal(CODES.DEPRECATED_FIELD);
        });
      }

      if (version >= 5) {
        it('refuses a contact that is not a string, without echoing it', () => {
          const doc = composeFixture(version);
          doc.contacts = [5];
          const entry = refusal(() => parseComposeDocument(doc, version, storedKeys(version)));
          expect(entry.code).to.equal(CODES.WRONG_TYPE);
          expect(entry.path).to.deep.equal(['contacts', 0]);
          expect(entry).to.not.have.property('value');
        });

        it('refuses a geolocation entry that is not a string', () => {
          const doc = composeFixture(version);
          doc.geolocation = [5];
          expect(refusal(() => parseComposeDocument(doc, version, storedKeys(version))).path).to.deep.equal(['geolocation', 0]);
        });
      }

      if (version >= 7) {
        it('refuses a node that is not a string', () => {
          const doc = composeFixture(version);
          doc.nodes = [5];
          expect(refusal(() => parseComposeDocument(doc, version, storedKeys(version))).path).to.deep.equal(['nodes', 0]);
        });
      }
    });
  }

  it('reports a key the version does not know as unknown, before its type', () => {
    const doc = composeFixture(4);
    doc.compose[0].secrets = 5;
    expect(refusal(() => parseComposeDocument(doc, 4, storedKeys(4))).code).to.equal(CODES.UNKNOWN_FIELD);
  });

  it('leaves a stored v8 component\'s vestigial keys unchecked', () => {
    const doc = composeFixture(8);
    Object.assign(doc.compose[0], { secrets: ['x'], tiered: 'yes', envFluxStorage: 5, cpubasic: null });
    expect(() => parseComposeDocument(doc, 8, storedKeys(8))).to.not.throw();
  });
});

describe('parseFlatDocument', () => {
  /** A production document of `version` the parser accepts, cloned. */
  function flatFixture(version) {
    const doc = specsFor(version).find((d) => {
      try { parseFlatDocument(structuredClone(d), version); return true; } catch { return false; }
    });
    expect(doc, `no v${version} fixture parses`).to.exist;
    return structuredClone(doc);
  }

  for (const version of [1, 2, 3]) {
    describe(`v${version}`, () => {
      it('accepts a production document', () => {
        expect(() => parseFlatDocument(flatFixture(version), version)).to.not.throw();
      });

      for (const field of ['enviromentParameters', 'commands', 'domains']) {
        it(`refuses a ${field} entry that is not a string, and a ${field} that is not a list`, () => {
          const doc = flatFixture(version);
          doc[field] = ['', 5];
          const entry = refusal(() => parseFlatDocument(doc, version));
          expect(entry.code).to.equal(CODES.WRONG_TYPE);
          expect(entry.path).to.deep.equal([field, 1]);
          doc[field] = 'a';
          expect(refusal(() => parseFlatDocument(doc, version)).path).to.deep.equal([field]);
        });
      }

      for (const field of ['ports', 'containerPorts']) {
        it(`refuses a ${field} entry that is neither a number nor a string`, () => {
          const doc = flatFixture(version);
          doc[field] = ['31000', {}];
          const entry = refusal(() => parseFlatDocument(doc, version));
          expect(entry.code).to.equal(CODES.WRONG_TYPE);
          expect(entry.path).to.deep.equal([field, 1]);
        });
      }

      if (version === 1) {
        for (const field of ['port', 'containerPort']) {
          it(`refuses a ${field} that is not a number, and one left out or null`, () => {
            const doc = flatFixture(version);
            for (const [value, code] of [[{}, CODES.WRONG_TYPE], [String(doc[field]), CODES.WRONG_TYPE], [null, CODES.MISSING_FIELD], [undefined, CODES.MISSING_FIELD]]) {
              doc[field] = value;
              const entry = refusal(() => parseFlatDocument(doc, version));
              expect(entry.path).to.deep.equal([field]);
              expect(entry.code, String(value)).to.equal(code);
            }
          });
        }
      }

      it('refuses a tiered that is not a boolean and a tier field that is not a number', () => {
        const doc = flatFixture(version);
        doc.tiered = 'yes';
        expect(refusal(() => parseFlatDocument(doc, version)).path).to.deep.equal(['tiered']);
        doc.tiered = true;
        doc.cpubasic = null;
        expect(refusal(() => parseFlatDocument(doc, version)).path).to.deep.equal(['cpubasic']);
      });
    });
  }
});

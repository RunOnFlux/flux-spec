/**
 * The v1-v8 doors against every cleartext spec on chain: each message gets the
 * same verdict from both doors as the checks it was accepted under give it, and
 * an accepted one builds the same spec (every serialization, the content hash).
 *
 * The reference is those checks transcribed below, in their order, building
 * through the version constructors. The doors' parsers add type checks no
 * document on chain fails; this is what holds them to that.
 */

import { expect } from 'chai';
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Chain, requireChain, submissionContext, ValidationError,
} from '@runonflux/flux-spec';
import {
  assertLegacyWireBounds, validateCommonFields, validateOwnerIdentity, validateFlatFields, validateCompose,
  validateInstances, validateContactsGeo, validateExpire, validateNodesStaticip, rejectUnknownKeys,
  rejectDeprecatedKeys, rejectUnknownComponentKeys, rejectDeprecatedComponentKeys, assertSemanticValid,
  assertCapacityValid, assertRestrictionsValid, TIERED_STILL_SIGNED,
} from '../../src/validation/documentValidator.js';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import { FluxAppSpecV2 } from '../../src/spec/FluxAppSpecV2.js';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const messagesPath = path.join(__dirname, '..', 'fixtures', 'all-messages.json');

const CLASSES = {
  1: FluxAppSpecV1, 2: FluxAppSpecV2, 3: FluxAppSpecV3, 4: FluxAppSpecV4,
  5: FluxAppSpecV5, 6: FluxAppSpecV6, 7: FluxAppSpecV7, 8: FluxAppSpecV8,
};
/**
 * Whether `version` is one the v1-v8 classes hold.
 * @param {unknown} version
 * @returns {version is 1|2|3|4|5|6|7|8}
 */
const isLegacyVersion = (version) => typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= 8;
const TIER_FIELDS = ['cpubasic', 'cpusuper', 'cpubamf', 'rambasic', 'ramsuper', 'rambamf', 'hddbasic', 'hddsuper', 'hddbamf'];

// ── The reference doors ──────────────────────────────────────────────

/** A flat document's spec fields, as its doors hand them to the constructor. */
function flatFields(doc, version) {
  const fields = {
    version: doc.version,
    name: doc.name,
    description: doc.description || '',
    owner: doc.owner,
    _repotag: doc.repotag,
    ...(version === 1
      ? { _port: doc.port }
      : { _ports: doc.ports || [], _domains: doc.domains || [] }),
    _enviromentParameters: doc.enviromentParameters || [],
    _commands: doc.commands || [],
    ...(version === 1
      ? { _containerPort: doc.containerPort }
      : { _containerPorts: doc.containerPorts || [] }),
    _containerData: doc.containerData || '',
    _cpu: doc.cpu,
    _ram: doc.ram,
    _hdd: doc.hdd,
    _tiered: doc.tiered || false,
    ...Object.fromEntries(TIER_FIELDS.map((tier) => [`_${tier}`, doc[tier]])),
    instances: version === 3 ? doc.instances : 3,
  };
  return fields;
}

/** A compose document's spec fields, as its doors hand them to the constructor. */
function composeFields(doc, version) {
  const fields = {
    version: doc.version,
    name: doc.name,
    description: doc.description || '',
    owner: doc.owner,
    instances: doc.instances,
  };
  if (version >= 5) {
    fields.contacts = doc.contacts || [];
    fields.geolocation = doc.geolocation || [];
  }
  if (version >= 6) fields.expire = doc.expire;
  if (version >= 7) {
    fields.nodes = doc.nodes || [];
    fields.staticip = doc.staticip || false;
  }
  return fields;
}

/** v8's own additions to its fields: the datacenter flag and the enterprise sentinel. */
function v8Extras(doc, fields) {
  if ('datacenter' in doc) fields.datacenter = doc.datacenter;
  if ('enterprise' in doc) fields._enterpriseSentinel = doc.enterprise;
  return fields;
}

/**
 * @param {1|2|3|4|5|6|7|8} version
 * @param {Record<string, unknown>} blob
 * @param {{chain: Chain, height?: number|undefined}} context
 */
function referenceFromSubmission(version, blob, context) {
  const Class = CLASSES[version];
  const chain = requireChain(context.chain, 'reference');
  assertLegacyWireBounds(blob);
  rejectUnknownKeys(blob, Class.knownKeys);
  if (version <= 3) {
    rejectDeprecatedKeys(blob, Class.deprecatedKeys, TIERED_STILL_SIGNED);
    validateCommonFields(blob, version);
    validateOwnerIdentity(blob.owner);
    validateFlatFields(blob);
    if (version === 3) validateInstances(blob.instances);
    const instance = new Class(flatFields(blob, version), blob, chain);
    assertRestrictionsValid(instance, context.height);
    return assertSemanticValid(instance, context);
  }
  validateCommonFields(blob, version);
  validateOwnerIdentity(blob.owner);
  if (version === 8) {
    validateInstances(blob.instances);
    validateContactsGeo(blob);
    validateExpire(blob.expire);
    validateNodesStaticip(blob);
    validateCompose(blob.compose);
    rejectUnknownComponentKeys(blob.compose, Class.knownComponentKeys);
    rejectDeprecatedComponentKeys(blob.compose, Class.deprecatedComponentKeys);
    const instance = new Class(v8Extras(blob, composeFields(blob, 8)), blob.compose, chain);
    assertRestrictionsValid(instance, context.height);
    return assertSemanticValid(instance, submissionContext(context, 'reference'));
  }
  validateCompose(blob.compose);
  rejectUnknownComponentKeys(blob.compose, Class.knownComponentKeys);
  rejectDeprecatedComponentKeys(blob.compose, Class.deprecatedComponentKeys, TIERED_STILL_SIGNED);
  validateInstances(blob.instances);
  if (version >= 5) validateContactsGeo(blob);
  if (version >= 6) validateExpire(blob.expire);
  if (version >= 7) validateNodesStaticip(blob);
  const instance = new Class(composeFields(blob, version), blob.compose, chain);
  assertRestrictionsValid(instance, context.height);
  return assertSemanticValid(instance, context);
}

/**
 * @param {1|2|3|4|5|6|7|8} version
 * @param {Record<string, unknown>} doc
 * @param {{chain: Chain, height?: number|undefined}} context
 */
function referenceDeserialize(version, doc, context) {
  const Class = CLASSES[version];
  const chain = requireChain(context.chain, 'reference');
  assertLegacyWireBounds(doc);
  const stored = (fields) => ({ ...fields, _hash: doc.hash, _height: doc.height });
  let instance;
  if (version <= 3) {
    validateCommonFields(doc, version);
    validateFlatFields(doc);
    if (version === 3) validateInstances(doc.instances);
    instance = new Class(stored(flatFields(doc, version)), doc, chain);
  } else if (version === 8) {
    validateCommonFields(doc, 8);
    validateInstances(doc.instances);
    validateContactsGeo(doc);
    validateExpire(doc.expire);
    validateNodesStaticip(doc);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, Class.knownComponentKeys);
    instance = new Class(v8Extras(doc, stored(composeFields(doc, 8))), doc.compose, chain);
  } else {
    validateCommonFields(doc, version);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, Class.knownComponentKeys);
    validateInstances(doc.instances);
    if (version >= 5) validateContactsGeo(doc);
    if (version >= 6) validateExpire(doc.expire);
    if (version >= 7) validateNodesStaticip(doc);
    instance = new Class(stored(composeFields(doc, version)), doc.compose, chain);
  }
  assertRestrictionsValid(instance, doc.height ?? context.height);
  return assertCapacityValid(instance);
}

// ── The comparison ──────────────────────────────────────────────────

/**
 * What a door made of a document: its verdict, and for a spec everything it serializes to.
 * @param {() => import('@runonflux/flux-spec').FluxAppSpecBase} build
 */
function outcome(build) {
  try {
    const spec = build();
    const allSerializations = Reflect.get(spec, 'allSerializations');
    /** @type {unknown[]} */
    const forms = typeof allSerializations === 'function' ? allSerializations.call(spec) : [spec.serialize()];
    return `accept ${forms.map((form) => JSON.stringify(form)).join('\n')} ${spec.contentHash()}`;
  } catch (err) {
    const first = ValidationError.isValidationError(err) ? err.errors[0] : undefined;
    return first ? `refuse ${first.code} ${JSON.stringify(first.path)}` : `throw ${err instanceof Error ? err.message : err}`;
  }
}

if (process.env['FLUX_SPEC_INTEGRATION'] !== '1') {
  describe('v1-v8 doors against the chain (integration)', function () {
    it('gated behind FLUX_SPEC_INTEGRATION=1 — run via npm run test:full', function () {
      this.skip();
    });
  });
} else {
  describe('v1-v8 doors against the chain (integration)', function () {
    this.timeout(1_200_000);

    it('give every cleartext message the verdict and the spec its checks gave it', function () {
      if (!fs.existsSync(messagesPath)) this.skip();
      const require = createRequire(import.meta.url);
      /** @type {Array<{hash: string, height?: number, appSpecifications?: Record<string, unknown>, zelAppSpecifications?: Record<string, unknown>}>} */
      const messages = require(messagesPath);
      const context = { chain: Chain.MAIN };
      /** @type {Array<{hash: string, door: string, reference: string, current: string}>} */
      const differing = [];
      let compared = 0;
      for (const message of messages) {
        const spec = message.appSpecifications || message.zelAppSpecifications;
        const version = spec?.['version'];
        if (!spec || !isLegacyVersion(version)) continue;
        if (version === 8 && typeof spec['enterprise'] === 'string' && spec['enterprise'] !== '') continue;
        const Class = CLASSES[version];
        const stored = { ...spec, height: message.height };
        const submitted = { ...context, height: message.height };
        /** @type {Array<[string, string, string]>} */
        const pairs = [
          ['deserialize', outcome(() => referenceDeserialize(version, structuredClone(stored), context)),
            outcome(() => Class.deserialize(structuredClone(stored), context))],
          ['fromSubmission', outcome(() => referenceFromSubmission(version, structuredClone(spec), submitted)),
            outcome(() => Class.fromSubmission(structuredClone(spec), submitted))],
        ];
        for (const [door, reference, current] of pairs) {
          if (reference !== current) differing.push({ hash: message.hash, door, reference: reference.slice(0, 200), current: current.slice(0, 200) });
        }
        compared += 1;
      }
      expect(compared, 'messages compared').to.be.above(60_000);
      expect(differing.slice(0, 10), `${differing.length} differ`).to.deep.equal([]);
    });
  });
}

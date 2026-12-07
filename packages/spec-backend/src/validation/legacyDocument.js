/**
 * The v1-v8 doors' parsers: each checks every structural rule of its document
 * form and narrows the document to the shape the version's constructor takes.
 * Nothing is built from a document these have not passed.
 *
 * Every rule here holds for every v1-v8 document on chain, cleartext and
 * decrypted: `deserialize` runs over all of them, and a refusal there forks
 * the node off the network.
 */

import { ValidationError } from '@runonflux/flux-spec';
import {
  validateCommonFields, validateFlatFields, validateCompose, validateInstances, validateContactsGeo,
  validateExpire, validateNodesStaticip, validateDatacenter, rejectUnknownComponentKeys, rejectDeprecatedComponentKeys,
  optionalArrayEntry, typedEntry, optionalTypedEntry, presentTypedEntry, listEntryTypeEntry,
} from './documentValidator.js';

/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { PathSegment } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { ComposeComponentV4Stored } from '../component/types.js' */
/** @import { ComposeComponentV7Stored } from '../component/types.js' */
/** @import { ComposeComponentV8Stored } from '../component/types.js' */
/** @import { FlatContainerFields } from '../component/types.js' */
/** @import { FlatContainerV1Fields } from '../component/types.js' */
/** @import { FlatContainerV2Fields } from '../component/types.js' */

/** @import { CommonDocumentFields } from './documentValidator.js' */
/**
 * A v1-v3 document once parsed: its container's fields sit at its root.
 * @typedef {SpecBlob & CommonDocumentFields & FlatContainerFields} FlatDocument
 */

/**
 * A v1-v3 document once parsed, by version: v1 states its one port pair, v2
 * and v3 their port lists, and v3 its instance count.
 * @typedef {{1: FlatDocument & FlatContainerV1Fields & {version: 1}, 2: FlatDocument & FlatContainerV2Fields & {version: 2},
 *   3: FlatDocument & FlatContainerV2Fields & {version: 3, instances: number}}} FlatDocumentByVersion
 */

/**
 * A v4-v8 document once parsed, its components in their version's stored form.
 * @template C
 * @typedef {SpecBlob & CommonDocumentFields & {instances: number, compose: C[]}} ComposeDocument
 */

/**
 * The fields a v4-v8 document states besides its components, by version.
 * @typedef {{4: {version: 4},
 *   5: {version: 5, contacts: string[], geolocation: string[]},
 *   6: {version: 6, contacts: string[], geolocation: string[], expire: number},
 *   7: {version: 7, contacts: string[], geolocation: string[], expire: number, nodes: string[], staticip: boolean},
 *   8: {version: 8, contacts: string[], geolocation: string[], expire: number, nodes: string[], staticip: boolean,
 *     datacenter?: boolean, enterprise?: ''|false}}} ComposeFieldsByVersion
 */

/**
 * Each compose version's stored component.
 * @typedef {{4: ComposeComponentV4Stored, 5: ComposeComponentV4Stored, 6: ComposeComponentV4Stored,
 *   7: ComposeComponentV7Stored, 8: ComposeComponentV8Stored}} StoredComponentByVersion
 */

/**
 * The component keys a door holds a compose document to. `deprecated` is given
 * by `fromSubmission` alone; `stillSigned` names the one value of a deprecated
 * key still accepted.
 * @typedef {{known: ReadonlySet<string>, deprecated?: ReadonlySet<string>|null|undefined,
 *   stillSigned?: Readonly<Record<string, unknown>>|undefined}} ComponentKeyRules
 */

/**
 * One field's type rule: the field, and the check that answers an entry for a
 * value of the wrong type.
 * @typedef {[string, (path: PathSegment[], value: unknown) => ?ErrorEntryInput]} FieldRule
 */

/** @param {unknown} v */
const isString = (v) => typeof v === 'string';
/** @param {unknown} v */
const isNumber = (v) => typeof v === 'number';
/** @param {unknown} v */
const isBoolean = (v) => typeof v === 'boolean';
/**
 * A port as written: a number, or the numeric string v2 and v3 wrote. Which
 * values are ports is a restriction, judged at the document's height.
 * @param {unknown} v
 */
const isPortValue = (v) => typeof v === 'number' || typeof v === 'string';

/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const optionalString = (path, value) => optionalTypedEntry(path, value, 'string', isString);
/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const optionalBoolean = (path, value) => optionalTypedEntry(path, value, 'boolean', isBoolean);
/**
 * The marker a v8 spec sent in the clear carries as `enterprise`: `false` or
 * the empty string, whichever form the owner signed.
 * @param {unknown} v
 */
const isClearMarker = (v) => v === false || v === '';

/**
 * The marker's check: absent passes, for registration's rule to judge; null is
 * missing, as the network reads it.
 * @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput}
 */
const clearMarker = (path, value) => (value === null
  ? typedEntry(path, value, "false or ''", isClearMarker)
  : presentTypedEntry(path, value, "false or ''", isClearMarker));
/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const requiredNumber = (path, value) => typedEntry(path, value, 'number', isNumber);
/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const tierNumber = (path, value) => presentTypedEntry(path, value, 'number', isNumber);
/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const stringList = (path, value) => optionalArrayEntry(path, value)
  || listEntryTypeEntry(path, value, 'string', isString);
/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const privateStringList = (path, value) => optionalArrayEntry(path, value)
  || listEntryTypeEntry(path, value, 'string', isString, { echo: false });
/** @type {(path: PathSegment[], value: unknown) => ?ErrorEntryInput} */
const portList = (path, value) => optionalArrayEntry(path, value)
  || listEntryTypeEntry(path, value, 'number', isPortValue);

const TIER_VALUE_FIELDS = Object.freeze(/** @type {const} */ ([
  'cpubasic', 'cpusuper', 'cpubamf', 'rambasic', 'ramsuper', 'rambamf', 'hddbasic', 'hddsuper', 'hddbamf',
]));

/** @type {readonly FieldRule[]} */
const TIER_RULES = [
  ['tiered', optionalBoolean],
  ...TIER_VALUE_FIELDS.map((field) => /** @satisfies {FieldRule} */ ([field, tierNumber])),
];

// `name`, `repotag`, `cpu`, `ram`, `hdd`, `ports` and `containerPorts` are
// `validateCompose`'s; a v8 component's vestigial keys are never read.
/** @type {readonly FieldRule[]} */
const COMPONENT_RULES = [
  ['description', optionalString],
  ['containerData', optionalString],
  ['environmentParameters', privateStringList],
  ['commands', privateStringList],
  ['domains', stringList],
];

/** @type {Readonly<Record<4|5|6|7|8, readonly FieldRule[]>>} */
const COMPONENT_RULES_BY_VERSION = Object.freeze({
  4: [...COMPONENT_RULES, ...TIER_RULES],
  5: [...COMPONENT_RULES, ...TIER_RULES],
  6: [...COMPONENT_RULES, ...TIER_RULES],
  7: [...COMPONENT_RULES, ...TIER_RULES, ['repoauth', optionalString], ['secrets', optionalString]],
  8: [...COMPONENT_RULES, ['repoauth', optionalString]],
});

// `repotag`, `cpu`, `ram`, `hdd` and `containerData` are `validateFlatFields`'.
/** @type {readonly FieldRule[]} */
const FLAT_RULES = [
  ['enviromentParameters', privateStringList],
  ['commands', privateStringList],
  ['ports', portList],
  ['containerPorts', portList],
  ['domains', stringList],
  ...TIER_RULES,
];

/** @type {Readonly<Record<1|2|3, readonly FieldRule[]>>} */
const FLAT_RULES_BY_VERSION = Object.freeze({
  1: [...FLAT_RULES, ['port', requiredNumber], ['containerPort', requiredNumber]],
  2: FLAT_RULES,
  3: FLAT_RULES,
});

/**
 * Throw the first breach of `rules` in `fields`.
 * @param {SpecBlob} fields
 * @param {readonly FieldRule[]} rules
 * @param {PathSegment[]} prefix
 * @throws {ValidationError}
 */
function assertFieldTypes(fields, rules, prefix) {
  for (const [field, check] of rules) {
    const entry = check([...prefix, field], fields[field]);
    if (entry) throw new ValidationError([entry]);
  }
}

/**
 * Throw for a tiered container that leaves out one of its nine tier values: a
 * tiered container states each, as the network requires of it.
 * @param {SpecBlob} fields
 * @param {PathSegment[]} prefix
 * @throws {ValidationError}
 */
function assertTiersStated(fields, prefix) {
  if (fields['tiered'] !== true) return;
  for (const field of TIER_VALUE_FIELDS) {
    const entry = typedEntry([...prefix, field], fields[field], 'number', isNumber);
    if (entry) throw new ValidationError([entry]);
  }
}

/**
 * Parse a v1-v3 (flat) document.
 * @template {1|2|3} V
 * @param {unknown} doc - the raw document, past the wire bounds
 * @param {V} version
 * @returns {asserts doc is FlatDocumentByVersion[V]}
 * @throws {ValidationError}
 */
export function parseFlatDocument(doc, version) {
  validateCommonFields(doc, version);
  validateFlatFields(doc);
  assertFieldTypes(doc, FLAT_RULES_BY_VERSION[version], []);
  assertTiersStated(doc, []);
  if (version === 3) validateInstances(doc.instances);
}

/**
 * Parse the fields a v4-v8 document states besides its components and its
 * enterprise marker: the fields a sealed v8 document holds in the clear.
 * @template {4|5|6|7|8} V
 * @param {unknown} doc - the raw document, past the wire bounds
 * @param {V} version
 * @returns {asserts doc is SpecBlob & CommonDocumentFields & {instances: number} & Omit<ComposeFieldsByVersion[V], 'enterprise'>}
 * @throws {ValidationError}
 */
export function parseLegacyHeader(doc, version) {
  validateCommonFields(doc, version);
  validateInstances(doc.instances);
  if (version >= 5) {
    validateContactsGeo(doc);
    assertFieldTypes(doc, [['contacts', privateStringList], ['geolocation', stringList]], []);
  }
  if (version >= 6) validateExpire(doc.expire);
  if (version >= 7) {
    validateNodesStaticip(doc);
    assertFieldTypes(doc, [['nodes', stringList]], []);
  }
  if (version === 8) validateDatacenter(doc);
}

/**
 * Parse a v4-v8 (compose) document.
 * @template {4|5|6|7|8} V
 * @param {unknown} doc - the raw document, past the wire bounds
 * @param {V} version
 * @param {ComponentKeyRules} keys
 * @returns {asserts doc is ComposeDocument<StoredComponentByVersion[V]> & ComposeFieldsByVersion[V]}
 * @throws {ValidationError}
 */
export function parseComposeDocument(doc, version, keys) {
  parseLegacyHeader(doc, version);
  if (version === 8) assertFieldTypes(doc, [['enterprise', clearMarker]], []);
  validateCompose(doc.compose);
  rejectUnknownComponentKeys(doc.compose, keys.known);
  rejectDeprecatedComponentKeys(doc.compose, keys.deprecated, keys.stillSigned);
  const rules = COMPONENT_RULES_BY_VERSION[version];
  for (const component of doc.compose) {
    assertFieldTypes(component, rules, ['compose', component.name]);
    if (version <= 7) assertTiersStated(component, ['compose', component.name]);
  }
}

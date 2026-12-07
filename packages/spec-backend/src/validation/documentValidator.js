/**
 * Input validation for legacy spec documents (v1-v8).
 *
 * These validators catch tampered, corrupted, or malformed documents.
 *
 * Every failure path throws `ValidationError` carrying a structured
 * `errors` array of `{path, code, message, meta?, value?}` entries — one
 * named class for every validation failure in the system, so callers can
 * `instanceof ValidationError` and branch on `code` without string-matching
 * messages.
 *
 * `path` is always an array of segments. A legacy component is addressed
 * `['compose', <name>]` and its fields `['compose', <name>, 'cpu']`, so a
 * name containing a dot stays one segment.
 */

import {
  ValidationError, CODES, isValidSigningIdentity, assertWireBounds, assertKnownPurpose, CURRENT_ERA_HEIGHT,
} from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';

/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { PathSegment } from '@runonflux/flux-spec' */
/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { ValidationContext } from '@runonflux/flux-spec' */

/**
 * The fields every v1-v8 document states: `name` and `owner` non-empty.
 * @typedef {{version: number, name: string, description: string, owner: string}} CommonDocumentFields
 */

/**
 * A v4-v8 compose element once `validateCompose` has judged it: an object with a
 * non-empty name.
 * @typedef {SpecBlob & {name: string}} ComponentBlob
 */

/**
 * Absent: `undefined` or `null`.
 * @param {unknown} value
 */
function absent(value) {
  return value === undefined || value === null;
}

/**
 * The field a message names: the last named segment of its path, so an entry
 * addressing one element of a list (`['commands', 3]`) is still about
 * `commands`.
 * @param {PathSegment[]} path
 * @returns {PathSegment|undefined}
 */
function fieldName(path) {
  for (const segment of [...path].reverse()) {
    if (typeof segment === 'string') return segment;
  }
  return path.at(-1);
}

/**
 * Whether a compose element carries the non-empty string name `stringEntry` accepts.
 * @param {object} element
 * @returns {element is ComponentBlob}
 */
function isNamedComponent(element) {
  const name = Reflect.get(element, 'name');
  return typeof name === 'string' && name.length > 0;
}

/**
 * Entry for a required string field, or null when the value is acceptable.
 *
 * Each of the three failures has its own code, so a consumer can tell them
 * apart.
 *
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {{allowEmpty?: boolean|undefined}} [options] - `allowEmpty` for the fields
 *   whose old guard was a bare `typeof !== 'string'` (description,
 *   containerData): an empty string was and stays acceptable there.
 * @returns {?ErrorEntryInput}
 */
function stringEntry(path, value, { allowEmpty = false } = {}) {
  if (absent(value)) {
    return { path, code: CODES.MISSING_FIELD, message: `Missing ${fieldName(path)}` };
  }
  if (typeof value !== 'string') {
    return {
      path,
      code: CODES.WRONG_TYPE,
      message: `Invalid ${fieldName(path)}: expected string`,
      meta: { expected: 'string' },
      value,
    };
  }
  if (!allowEmpty && value === '') {
    return {
      path,
      code: CODES.INVALID_VALUE,
      message: `Invalid ${fieldName(path)}: must not be empty`,
      value,
    };
  }
  return null;
}

/**
 * Entry for a required field of a given primitive shape, or null.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {string} expected
 * @param {(value: unknown) => boolean} test
 * @returns {?ErrorEntryInput}
 */
export function typedEntry(path, value, expected, test) {
  if (absent(value)) {
    return { path, code: CODES.MISSING_FIELD, message: `Missing ${fieldName(path)}` };
  }
  if (!test(value)) {
    return {
      path,
      code: CODES.WRONG_TYPE,
      message: `Invalid ${fieldName(path)}: expected ${expected}`,
      meta: { expected },
      value,
    };
  }
  return null;
}

/** @param {PathSegment[]} path @param {unknown} value */
const numberEntry = (path, value) => typedEntry(path, value, 'number', (v) => typeof v === 'number');
/** @param {PathSegment[]} path @param {unknown} value */
const booleanEntry = (path, value) => typedEntry(path, value, 'boolean', (v) => typeof v === 'boolean');
/** @param {PathSegment[]} path @param {unknown} value */
const arrayEntry = (path, value) => typedEntry(path, value, 'array', Array.isArray);

/**
 * Throw the array check's entry for a required list field.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @returns {asserts value is unknown[]}
 * @throws {ValidationError}
 */
function assertArrayField(path, value) {
  const entry = arrayEntry(path, value);
  if (entry) throw new ValidationError([entry]);
}

/**
 * The array check for a field a component may legitimately omit. Absence is a
 * different question from a wrong type — the version classes fill an absent
 * list with an empty one — so only a value that is present and is not a list
 * produces an entry.
 * @param {PathSegment[]} path
 * @param {unknown} value
 */
export const optionalArrayEntry = (path, value) => (
  value === undefined || value === null ? null : arrayEntry(path, value)
);

/**
 * The type check for a field a document may leave out or state as null, either
 * of which takes the field's default.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {string} expected
 * @param {(value: unknown) => boolean} test
 * @returns {?ErrorEntryInput}
 */
export function optionalTypedEntry(path, value, expected, test) {
  return absent(value) ? null : typedEntry(path, value, expected, test);
}

/**
 * The type check for a field a document may leave out but is kept as written
 * when present, so a null is a value of the wrong type.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {string} expected
 * @param {(value: unknown) => boolean} test
 * @returns {?ErrorEntryInput}
 */
export function presentTypedEntry(path, value, expected, test) {
  if (value === undefined || test(value)) return null;
  return {
    path,
    code: CODES.WRONG_TYPE,
    message: `Invalid ${fieldName(path)}: expected ${expected}`,
    meta: { expected },
    value,
  };
}

/**
 * WRONG_TYPE at the first entry of a list that fails `test`; null for a value
 * that is not a list, whose own check is `optionalArrayEntry`.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {string} expected
 * @param {(value: unknown) => boolean} test
 * @param {{echo?: boolean|undefined}} [options] - `echo: false` for a list whose entries
 *   are the owner's business
 * @returns {?ErrorEntryInput}
 */
export function listEntryTypeEntry(path, value, expected, test, { echo = true } = {}) {
  if (!Array.isArray(value)) return null;
  for (const [index, entry] of value.entries()) {
    if (!test(entry)) {
      return {
        path: [...path, index],
        code: CODES.WRONG_TYPE,
        message: `Invalid ${fieldName(path)}: expected ${expected}`,
        meta: { expected },
        ...(echo ? { value: entry } : {}),
      };
    }
  }
  return null;
}

/**
 * Every entry of a legacy port list is a port number: a value that is not a
 * port would reach the chain signed and paid for and never run.
 *
 * A numeric STRING is a port. v2 and v3 wrote every port that way; `Number()`
 * reads them identically, and refusing the spelling would refuse real history.
 * What is refused is a value that is not a port at all.
 *
 * WHICH ports an app may take is the node's question, not the spec's — a banned
 * range is a property of the host, and install time owns it.
 *
 * @param {PathSegment[]} path
 * @param {unknown} value - the already-validated array, or undefined
 * @returns {?ErrorEntryInput} a ValidationError entry, or null
 */
function portListEntry(path, value) {
  if (!Array.isArray(value)) return null;
  for (const port of value) {
    const n = typeof port === 'string' && /^[0-9]+$/.test(port) ? Number(port) : port;
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      return {
        path,
        code: CODES.OUT_OF_RANGE,
        message: 'port must be an integer between 1 and 65535',
        meta: { minimum: 1, maximum: 65535 },
        value: port,
      };
    }
  }
  return null;
}

/**
 * A port as the network reads it: a numeric string is the number it spells,
 * anything else is itself. v2 and v3 wrote every port as a string.
 *
 * @template T
 * @param {T} value
 * @returns {number|T}
 */
export function asPort(value) {
  return typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
}

// ── Restriction entry builders ─────────────────────────────────────────
//
// Each carries no version and no height: the bound arrives from the class that
// owns it, and a builder only says how a breach is reported. A builder answers
// null for a value of the wrong type — which type a field must have is the
// verdict of the shape validators above, given before any of these run.
//
// `echo: false` keeps the value out of the entry, for a field whose contents
// are the owner's business (an environment entry, a contact, a credential);
// the length still travels in `meta`. `meta` is merged into the entry's, for
// a rule that wants to say which height it applied.

/**
 * OUT_OF_RANGE when a string's length leaves [min, max].
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {{min?: number|undefined, max?: number|undefined, echo?: boolean|undefined, meta?: Record<string, unknown>|undefined}} [options]
 * @returns {?ErrorEntryInput}
 */
export function lengthEntry(path, value, {
  min = 0, max = Infinity, echo = true, meta = {},
} = {}) {
  if (typeof value !== 'string') return null;
  const { length } = value;
  if (length >= min && length <= max) return null;
  const short = length < min;
  return {
    path,
    code: CODES.OUT_OF_RANGE,
    message: short
      ? `Invalid ${fieldName(path)}: at least ${min} character${min === 1 ? '' : 's'}`
      : `Invalid ${fieldName(path)}: at most ${max} characters`,
    meta: { ...(short ? { minimum: min } : { maximum: max }), length, ...meta },
    ...(echo ? { value } : {}),
  };
}

/**
 * OUT_OF_RANGE when a list has more than `max` or fewer than `min` entries.
 * The list itself is never echoed.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {{min?: number|undefined, max?: number|undefined, meta?: Record<string, unknown>|undefined}} [options]
 * @returns {?ErrorEntryInput}
 */
export function countEntry(path, value, { min = 0, max = Infinity, meta = {} } = {}) {
  if (!Array.isArray(value)) return null;
  const count = value.length;
  if (count >= min && count <= max) return null;
  const few = count < min;
  return {
    path,
    code: CODES.OUT_OF_RANGE,
    message: few
      ? `Invalid ${fieldName(path)}: at least ${min} ${min === 1 ? 'entry' : 'entries'}`
      : `Invalid ${fieldName(path)}: at most ${max} entries`,
    meta: { ...(few ? { minItems: min } : { maxItems: max }), count, ...meta },
  };
}

/**
 * INVALID_VALUE when a list does not pair one-to-one with the list it
 * accompanies (a container port and a domain per host port).
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {PathSegment[]} pairedPath
 * @param {unknown} paired
 * @returns {?ErrorEntryInput}
 */
export function pairedCountEntry(path, value, pairedPath, paired) {
  if (!Array.isArray(value) || !Array.isArray(paired) || value.length === paired.length) return null;
  return {
    path,
    code: CODES.INVALID_VALUE,
    message: `Invalid ${fieldName(path)}: one entry per entry of ${fieldName(pairedPath)}`,
    meta: { expected: paired.length, actual: value.length, pairedWith: fieldName(pairedPath) },
  };
}

/**
 * WRONG_TYPE when the value is not a finite number, OUT_OF_RANGE when it
 * leaves [min, max].
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {{min?: number|undefined, max?: number|undefined, meta?: Record<string, unknown>|undefined}} [options]
 * @returns {?ErrorEntryInput}
 */
export function rangeEntry(path, value, { min = -Infinity, max = Infinity, meta = {} } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      path,
      code: CODES.WRONG_TYPE,
      message: `Invalid ${fieldName(path)}: expected number`,
      meta: { expected: 'number' },
      value,
    };
  }
  if (value >= min && value <= max) return null;
  return {
    path,
    code: CODES.OUT_OF_RANGE,
    message: `Invalid ${fieldName(path)}: must be between ${min} and ${max}`,
    meta: { minimum: min, maximum: max, ...meta },
    value,
  };
}

/**
 * INVALID_VALUE when a string does not match `pattern`; `allowed` names what
 * does, for the message.
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {RegExp} pattern
 * @param {string} allowed
 * @returns {?ErrorEntryInput}
 */
export function patternEntry(path, value, pattern, allowed) {
  if (typeof value !== 'string' || pattern.test(value)) return null;
  return {
    path,
    code: CODES.INVALID_VALUE,
    message: `Invalid ${fieldName(path)}: only ${allowed}`,
    meta: { pattern: String(pattern), allowed },
    value,
  };
}

/**
 * RESERVED_NAME when a string starts with a reserved prefix (case-sensitive)
 * or is a reserved name (case-insensitive).
 * @param {PathSegment[]} path
 * @param {unknown} value
 * @param {{prefixes?: readonly string[]|undefined, names?: readonly string[]|undefined}} [reserved]
 * @returns {?ErrorEntryInput}
 */
export function reservedNameEntry(path, value, { prefixes = [], names = [] } = {}) {
  if (typeof value !== 'string') return null;
  const prefix = prefixes.find((p) => value.startsWith(p));
  const name = names.find((n) => n.toLowerCase() === value.toLowerCase());
  if (prefix === undefined && name === undefined) return null;
  return {
    path,
    code: CODES.RESERVED_NAME,
    message: prefix !== undefined
      ? `Invalid ${fieldName(path)}: must not start with "${prefix}"`
      : `Invalid ${fieldName(path)}: "${name}" is reserved`,
    meta: prefix !== undefined ? { reservedPrefix: prefix } : { reservedName: name },
    value,
  };
}

/**
 * RESERVED_NAME when a host port is one the platform keeps for itself.
 * @param {PathSegment[]} path
 * @param {unknown} port
 * @param {(port: number) => boolean} isReserved
 * @returns {?ErrorEntryInput}
 */
export function bannedPortEntry(path, port, isReserved) {
  if (typeof port !== 'number' || !isReserved(port)) return null;
  return {
    path,
    code: CODES.RESERVED_NAME,
    message: `Invalid ${fieldName(path)}: port ${port} is reserved by the platform`,
    meta: { reservedPort: port },
    value: port,
  };
}

/**
 * Run a spec instance's `validateSemantics(context)` hook and throw a
 * `ValidationError` if it returns any errors. Used by the v1-v8 class
 * `fromSubmission` methods to enforce semantic rules (resource bounds,
 * per-tier totals, quantization, what may travel in the clear) on
 * user-submitted input. The context is the submission's — `purpose` and
 * `encrypted`, as `FluxAppSpecBase.fromSubmission` documents them — and an
 * unknown purpose is refused before the hook reads it.
 *
 * Returns the instance unchanged on success, enabling chain-style:
 *   return assertSemanticValid(new FluxAppSpecV8(fields, compose), context);
 *
 * @template {{validateSemantics(context: ValidationContext): ErrorEntryInput[]}} T
 * @param {T} instance
 * @param {ValidationContext} [context]
 * @returns {T}
 */
export function assertSemanticValid(instance, context = {}) {
  assertKnownPurpose(context.purpose);
  const errors = instance.validateSemantics(context);
  if (errors.length > 0) {
    throw new ValidationError(errors);
  }
  return instance;
}

/**
 * Run a spec instance's `validateCapacity()` hook and throw a
 * `ValidationError` if it returns any errors. Used by the v1-v8 class
 * `deserialize` methods to check aggregate resource totals against tier
 * caps without enforcing per-component quantization rules that may not
 * have existed when the spec was submitted.
 *
 * @template {{validateCapacity(): ErrorEntryInput[]}} T
 * @param {T} instance
 * @returns {T}
 */
export function assertCapacityValid(instance) {
  const errors = instance.validateCapacity();
  if (errors.length > 0) {
    throw new ValidationError(errors);
  }
  return instance;
}

/** The height a rule is judged at when the caller states none: the rules in force now. */
export { CURRENT_ERA_HEIGHT };

/**
 * A stated, finite height, or the current era.
 * @param {unknown} height
 * @returns {number}
 */
export function heightOrCurrentEra(height) {
  return typeof height === 'number' && Number.isFinite(height) ? height : CURRENT_ERA_HEIGHT;
}

/**
 * Run a spec instance's `validateRestrictions(height)` hook and throw a
 * `ValidationError` if it returns any errors. Used by BOTH doors of every
 * v1-v8 class: `deserialize` passes the document's own height, `fromSubmission`
 * the height in its context, and an unstated height is the current era.
 *
 * Returns the instance unchanged on success.
 *
 * @template {{validateRestrictions(height: number): ErrorEntryInput[]}} T
 * @param {T} instance
 * @param {unknown} height
 * @returns {T}
 */
export function assertRestrictionsValid(instance, height) {
  const errors = instance.validateRestrictions(heightOrCurrentEra(height));
  if (errors.length > 0) {
    throw new ValidationError(errors);
  }
  return instance;
}

/**
 * Reject unknown top-level keys on a submission.
 * @param {object} blob - The raw submission
 * @param {ReadonlySet<string>} knownKeys - Allowed key set for this version
 * @throws {ValidationError} UNKNOWN_FIELD at the document root, with every
 *   unrecognised key in `meta.fields`
 */
export function rejectUnknownKeys(blob, knownKeys) {
  const unknown = Object.keys(blob).filter((k) => !knownKeys.has(k));
  if (unknown.length > 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.UNKNOWN_FIELD,
      message: `Unknown fields: ${unknown.join(', ')}`,
      meta: { fields: unknown },
    }]);
  }
}

/**
 * Reject unknown keys on compose component blobs.
 *
 * `validateCompose` runs before this at every call site and guarantees a
 * non-empty string `name` on every element, so the component is addressable
 * by name.
 *
 * @param {ComponentBlob[]} compose - The compose array
 * @param {ReadonlySet<string>} knownComponentKeys - Allowed component key set
 * @throws {ValidationError} UNKNOWN_FIELD at the offending component
 */
export function rejectUnknownComponentKeys(compose, knownComponentKeys) {
  for (const comp of compose) {
    const unknown = Object.keys(comp).filter((k) => !knownComponentKeys.has(k));
    if (unknown.length > 0) {
      throw new ValidationError([{
        path: ['compose', comp.name],
        code: CODES.UNKNOWN_FIELD,
        message: `Unknown fields in component "${comp.name}": ${unknown.join(', ')}`,
        meta: { component: comp.name, fields: unknown },
      }]);
    }
  }
}

// The values of deprecated v1-v7 keys a submission still carries. Every v1-v7 spec is
// signed with `tiered` in it, false unless it asks for tiers, and its signature is
// checked over that form, so a client sends `tiered: false`.
export const TIERED_STILL_SIGNED = Object.freeze({ tiered: false });

// tiered + per-tier sub-fields. Valid for v1-v7 historically, but no
// longer accepted on new submissions, bar `tiered: false` (TIERED_STILL_SIGNED).
export const DEPRECATED_TIERED_KEYS = new Set([
  'tiered',
  'cpubasic', 'cpusuper', 'cpubamf',
  'rambasic', 'ramsuper', 'rambamf',
  'hddbasic', 'hddsuper', 'hddbamf',
]);

// Vestigial v7-era component fields some v8 enterprise payloads carry inside the
// encrypted compose (`secrets: ""`, `tiered`, `envFluxStorage`). They live only
// inside the encrypted blob, so they affect no signature/hash (v8 signs the outer
// wire form). Kept in v8 `knownComponentKeys` (tolerated on the deserialize/decrypt
// path) but listed as `deprecatedComponentKeys` so `fromSubmission` REJECTS them on
// new submissions. AppComponentV8 never reads them, so tolerated values are dropped.
export const VESTIGIAL_V8_COMPONENT_KEYS = new Set([
  'secrets',
  'envFluxStorage',
  ...DEPRECATED_TIERED_KEYS,
]);

/**
 * @param {string} key
 * @param {unknown} value
 * @param {ReadonlySet<string>} deprecatedKeys
 * @param {Readonly<Record<string, unknown>>} stillSigned
 */
function isDeprecatedValue(key, value, deprecatedKeys, stillSigned) {
  if (!deprecatedKeys.has(key)) return false;
  return !(Object.hasOwn(stillSigned, key) && Object.is(value, stillSigned[key]));
}

/**
 * Reject deprecated top-level keys on a new submission.
 *
 * DEPRECATED_FIELD rather than UNKNOWN_FIELD: the key is one the platform
 * recognises and used to accept, which is a different thing to tell a
 * submitter than "we have never heard of this". Only the code separates
 * them — both land at the same path.
 *
 * @param {SpecBlob} blob - The raw submission
 * @param {?ReadonlySet<string>} [deprecatedKeys] - Keys no longer accepted
 * @param {Readonly<Record<string, unknown>>} [stillSigned] - key -> the one value of a deprecated key still
 *   accepted, because the version's signed form carries it (TIERED_STILL_SIGNED)
 * @throws {ValidationError} DEPRECATED_FIELD at the document root
 */
export function rejectDeprecatedKeys(blob, deprecatedKeys, stillSigned = {}) {
  if (!deprecatedKeys || deprecatedKeys.size === 0) return;
  const found = Object.keys(blob).filter((k) => isDeprecatedValue(k, blob[k], deprecatedKeys, stillSigned));
  if (found.length > 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.DEPRECATED_FIELD,
      message: `Deprecated fields no longer accepted on new submissions: ${found.join(', ')}`,
      meta: { fields: found },
    }]);
  }
}

/**
 * Reject deprecated keys on compose component blobs for new submissions.
 * @param {ComponentBlob[]} compose - The compose array
 * @param {?ReadonlySet<string>} [deprecatedKeys] - Keys no longer accepted
 * @param {Readonly<Record<string, unknown>>} [stillSigned] - as rejectDeprecatedKeys
 * @throws {ValidationError} DEPRECATED_FIELD at the offending component
 */
export function rejectDeprecatedComponentKeys(compose, deprecatedKeys, stillSigned = {}) {
  if (!deprecatedKeys || deprecatedKeys.size === 0) return;
  for (const comp of compose) {
    const found = Object.keys(comp).filter((k) => isDeprecatedValue(k, comp[k], deprecatedKeys, stillSigned));
    if (found.length > 0) {
      throw new ValidationError([{
        path: ['compose', comp.name],
        code: CODES.DEPRECATED_FIELD,
        message: `Deprecated fields in component "${comp.name}" no longer accepted on new submissions: ${found.join(', ')}`,
        meta: { component: comp.name, fields: found },
      }]);
    }
  }
}

/**
 * Refuse anything that is not a document before a guard reads a field off it.
 *
 * A door's contract is that an unacceptable input comes back as a
 * ValidationError, and every guard here honours it — but only once something
 * has established there is an object to read. `Object.keys(null)` raises a
 * TypeError, which `isValidationError()` answers no to, so the submitter is
 * told the library faulted rather than that their document was invalid.
 *
 * It therefore runs from `assertLegacyWireBounds`, the one call first at every
 * legacy door, and from `validateCommonFields`, which stays self-contained for
 * a caller reaching it directly.
 *
 * The document is not echoed back: it is the whole submission, and a rejection
 * quoting it turns one bad field into a megabyte of error.
 *
 * @param {unknown} doc - The raw document
 * @returns {asserts doc is SpecBlob}
 * @throws {ValidationError} WRONG_TYPE when it is not a plain object
 */
export function assertDocumentObject(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new ValidationError([{
      path: [],
      code: CODES.WRONG_TYPE,
      message: 'Invalid document: expected a non-null object',
      meta: { expected: 'object' },
    }]);
  }
}

/**
 * Validate common fields present on all spec versions.
 * @param {unknown} doc - The raw document
 * @param {number} expectedVersion - The expected version number
 * @returns {asserts doc is SpecBlob & CommonDocumentFields}
 * @throws {ValidationError} On invalid input
 */
export function validateCommonFields(doc, expectedVersion) {
  assertDocumentObject(doc);

  if (doc.version !== expectedVersion) {
    throw new ValidationError([{
      path: ['version'],
      code: CODES.VERSION_MISMATCH,
      message: `Invalid version: expected ${expectedVersion}, got ${doc.version}`,
      meta: { expected: expectedVersion, actual: doc.version },
      value: doc.version,
    }]);
  }

  // First failure wins.
  const entry = stringEntry(['name'], doc.name)
    || stringEntry(['description'], doc.description, { allowEmpty: true })
    || stringEntry(['owner'], doc.owner);
  if (entry) throw new ValidationError([entry]);
}

/**
 * The largest a legacy wire document may be.
 *
 * v1-v8 are FROZEN: their specs are on chain and every node re-validates them
 * on sync, so a bound that rejected one historical spec would fork the node
 * applying it off the network. This cap sits far above the largest legacy spec
 * on chain, and the depth limit of 32 far above the deepest.
 *
 * `SealedSpecV8.maxWireBytes` is this constant. A sealed container is the
 * same legacy wire document with its compose moved inside a base64 string, so
 * one number bounds both.
 */
export const LEGACY_MAX_WIRE_BYTES = 1024 * 1024;

/**
 * Bound an untrusted legacy wire document before anything walks it.
 *
 * Unbounded, a document nested past the engine's stack limit (~6,250 levels,
 * about 12.9 KB) is not rejected: the constructor deep-freezes it, `deepFreeze`
 * recurses once per level, and the RangeError escapes as a crash on whichever
 * node received the message and on every node it relays to.
 *
 * One applier, called from all EIGHTEEN legacy doors — `deserialize` AND
 * `fromSubmission` on each of the eight cleartext versions, and both doors of
 * the sealed v8 container — for the reason `FluxAppSpecBase.maxInputBytes`
 * gives: a bound that each version applied for itself is a bound one version
 * can quietly lack.
 *
 * It also asserts the input is a document at all, because this runs first and
 * nothing else does — see `assertDocumentObject`.
 *
 * The sequence and its order live in `assertWireBounds`, which every door in
 * the library uses; this names the legacy cap and nothing else. The reserved-key
 * scan applies here too.
 *
 * @param {unknown} doc - The raw wire document
 * @throws {ValidationError} DOCUMENT_TOO_DEEP or DOCUMENT_TOO_LARGE
 */
export function assertLegacyWireBounds(doc) {
  assertDocumentObject(doc);
  assertWireBounds(doc, LEGACY_MAX_WIRE_BYTES, 'spec');
}

/**
 * Validate that an owner is an identity a signature can be verified against.
 *
 * Submission-only, and deliberately NOT folded into `validateCommonFields`: a
 * document already on chain carries whatever owner it was accepted with and has
 * to keep parsing on every replay. `fromSubmission` and `deserialize` already
 * draw that line — v8 rejects vestigial component keys on one and drops them on
 * the other — so this needs no new concept and no height gate.
 *
 * An update verifies against the owner already on record and never against the
 * incoming one, so the incoming value is payload: covered by the signature, and
 * otherwise unexamined. Without this, a spec can name an owner nobody holds the
 * key to, and the app it names is then unmanageable by anyone — no update, no
 * renewal, no transfer back — including by the owner who set it.
 *
 * @param {unknown} owner - The owner field from the submission
 * @throws {ValidationError} On an owner that cannot be signed for
 */
export function validateOwnerIdentity(owner) {
  if (!isValidSigningIdentity(owner)) {
    throw new ValidationError([{
      path: ['owner'],
      code: CODES.UNSIGNABLE_IDENTITY,
      message: 'Owner must be a Flux ID or an Ethereum address',
      value: owner,
    }]);
  }
}

/**
 * Validate a v1-v3 flat spec has required container fields.
 * @param {SpecBlob} doc
 * @throws {ValidationError}
 */
export function validateFlatFields(doc) {
  const entry = stringEntry(['repotag'], doc.repotag)
    || numberEntry(['cpu'], doc.cpu)
    || numberEntry(['ram'], doc.ram)
    || numberEntry(['hdd'], doc.hdd)
    || stringEntry(['containerData'], doc.containerData, { allowEmpty: true });
  if (entry) throw new ValidationError([entry]);
}

/**
 * Validate a v4+ compose array.
 * @param {unknown} compose - The compose field
 * @returns {asserts compose is ComponentBlob[]}
 * @throws {ValidationError}
 */
export function validateCompose(compose) {
  assertArrayField(['compose'], compose);
  const elements = compose;

  // OUT_OF_RANGE, as v9 refuses an empty components map, so both versions refuse
  // it in one vocabulary. The sealed v8 sentinel (an empty compose) never reaches
  // here: SealedSpecV8 asserts it itself.
  if (elements.length === 0) {
    throw new ValidationError([{
      path: ['compose'],
      code: CODES.OUT_OF_RANGE,
      message: 'Invalid compose: must declare at least one component',
      meta: { minItems: 1 },
    }]);
  }

  // Every consumer keys components by name, so a repeated name would merge two
  // components into one and count their capacity once. v9's format (an object
  // keyed by name) cannot repeat one, so only v4-v8 assert it.
  /** @type {Set<string>} */
  const seenNames = new Set();
  /** @type {ComponentBlob[]} */
  const components = [];

  for (const [i, element] of elements.entries()) {
    if (!element || typeof element !== 'object') {
      throw new ValidationError([{
        path: ['compose', i],
        code: CODES.WRONG_TYPE,
        message: `Invalid compose element at index ${i}: expected object`,
        meta: { expected: 'object', index: i },
        value: element,
      }]);
    }

    // Element addressed by index: without a valid name there is nothing
    // else to address it by.
    if (!isNamedComponent(element)) {
      const name = Reflect.get(element, 'name');
      throw new ValidationError([present(stringEntry(['compose', i, 'name'], name) ?? undefined, 'the entry for a component name refused')]);
    }
    const comp = element;
    components.push(comp);

    if (seenNames.has(comp.name)) {
      throw new ValidationError([{
        path: ['compose', i, 'name'],
        code: CODES.DUPLICATE_VALUE,
        message: `Duplicate component name ${comp.name}`,
        meta: { componentName: comp.name, index: i },
        value: comp.name,
      }]);
    }
    seenNames.add(comp.name);

    // Past that guard `comp.name` is a non-empty string, which is why the
    // fields below address the component by name.
    //
    // The list fields are checked alongside the scalars: a list declared as
    // text would be read as a string (`ports: "[31000]"` as characters).
    const entry = stringEntry(['compose', comp.name, 'repotag'], comp.repotag)
      || numberEntry(['compose', comp.name, 'cpu'], comp.cpu)
      || numberEntry(['compose', comp.name, 'ram'], comp.ram)
      || numberEntry(['compose', comp.name, 'hdd'], comp.hdd)
      || optionalArrayEntry(['compose', comp.name, 'ports'], comp.ports)
      || optionalArrayEntry(['compose', comp.name, 'domains'], comp.domains)
      || optionalArrayEntry(['compose', comp.name, 'environmentParameters'], comp.environmentParameters)
      || optionalArrayEntry(['compose', comp.name, 'commands'], comp.commands)
      || optionalArrayEntry(['compose', comp.name, 'containerPorts'], comp.containerPorts)
      || portListEntry(['compose', comp.name, 'ports'], comp.ports)
      || portListEntry(['compose', comp.name, 'containerPorts'], comp.containerPorts);
    if (entry) throw new ValidationError([entry]);
  }

  // One host port, one binding — within a component as well as across them.
  // Docker refuses to bind a host port twice (`bind: address already in use`),
  // so a component claiming one for two container ports is a container that
  // will not start. It is also what makes the host port a component's port
  // identity: `ports` is keyed by it, and a repeat would resolve to one entry
  // and silently drop the other binding.
  for (const comp of components) {
    const seenHostPorts = new Set();
    for (const port of (Array.isArray(comp.ports) ? comp.ports : [])) {
      const key = String(port);
      if (seenHostPorts.has(key)) {
        throw new ValidationError([{
          path: ['compose', comp.name, 'ports'],
          code: CODES.DUPLICATE_VALUE,
          message: `Duplicate hostPort ${port} within ${comp.name}`,
          meta: { hostPort: port, componentName: comp.name },
          value: port,
        }]);
      }
      seenHostPorts.add(key);
    }
  }

  // One host port, one component. Two of an app's own components claiming the
  // same port is a spec that cannot run: the node binds the first and docker
  // refuses the second, which is a container that will not start and no
  // statement of why. v9 refuses the same shape at submission and names both
  // sides.
  /** @type {Map<string, string>} */
  const portOwner = new Map();
  for (const comp of components) {
    for (const port of (Array.isArray(comp.ports) ? comp.ports : [])) {
      const key = String(port);
      const owner = portOwner.get(key);
      if (owner !== undefined && owner !== comp.name) {
        throw new ValidationError([{
          path: ['compose', comp.name, 'ports'],
          code: CODES.DUPLICATE_VALUE,
          message: `Duplicate hostPort ${port} (also in ${owner})`,
          meta: { hostPort: port, otherComponent: owner },
          value: port,
        }]);
      }
      portOwner.set(key, comp.name);
    }
  }
}

/**
 * Validate v3+ instances field.
 * @param {unknown} instances
 * @throws {ValidationError}
 */
export function validateInstances(instances) {
  const entry = numberEntry(['instances'], instances);
  if (entry) throw new ValidationError([entry]);

  if (!Number.isInteger(instances)) {
    throw new ValidationError([{
      path: ['instances'],
      code: CODES.WRONG_TYPE,
      message: 'Invalid instances: expected integer',
      meta: { expected: 'integer' },
      value: instances,
    }]);
  }
  if (typeof instances !== 'number' || instances < 1) {
    throw new ValidationError([{
      path: ['instances'],
      code: CODES.OUT_OF_RANGE,
      message: 'Invalid instances: must be at least 1',
      meta: { minimum: 1 },
      value: instances,
    }]);
  }
}

/**
 * Validate v5+ contacts and geolocation.
 * @param {SpecBlob} doc
 * @throws {ValidationError}
 */
export function validateContactsGeo(doc) {
  const entry = arrayEntry(['contacts'], doc.contacts)
    || arrayEntry(['geolocation'], doc.geolocation);
  if (entry) throw new ValidationError([entry]);
}

/**
 * Validate v6+ expire field.
 * @param {unknown} expire
 * @throws {ValidationError}
 */
export function validateExpire(expire) {
  const entry = numberEntry(['expire'], expire);
  if (entry) throw new ValidationError([entry]);

  if (!Number.isInteger(expire)) {
    throw new ValidationError([{
      path: ['expire'],
      code: CODES.WRONG_TYPE,
      message: 'Invalid expire: expected integer',
      meta: { expected: 'integer' },
      value: expire,
    }]);
  }
}

/**
 * Validate v7+ nodes and staticip.
 * @param {SpecBlob} doc
 * @throws {ValidationError}
 */
export function validateNodesStaticip(doc) {
  const entry = arrayEntry(['nodes'], doc.nodes)
    || booleanEntry(['staticip'], doc.staticip);
  if (entry) throw new ValidationError([entry]);
}

/**
 * Validate v8's optional `datacenter`: absent, or a boolean.
 * @param {SpecBlob} doc
 * @returns {asserts doc is SpecBlob & {datacenter?: boolean}}
 * @throws {ValidationError}
 */
export function validateDatacenter(doc) {
  const entry = presentTypedEntry(['datacenter'], doc['datacenter'], 'boolean', (value) => typeof value === 'boolean');
  if (entry) throw new ValidationError([entry]);
}

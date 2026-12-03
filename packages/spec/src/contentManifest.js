import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { canonicalJson } from './canonicalJson.js';
import { findReservedKeys } from './reservedKeys.js';
import { withinMaxDepth, MAX_DOCUMENT_DEPTH } from './depth.js';
import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';
import { renderPath } from './errorPath.js';
import { utf8ByteLength } from './bytes.js';

/**
 * A content manifest: the content an app's slots hold, signed by its owner.
 * @typedef {object} ContentManifest
 * @property {string} appName
 * @property {string} identity - the app's identity, so the manifest is never valid for a later app of the same name
 * @property {number} version - from 1
 * @property {number} ownedFrom - the height the signer took the app; 0 for a registration's first manifest
 * @property {number} timestamp - unix epoch milliseconds
 * @property {string} ownerSignature
 * @property {Record<string, {hash: string}> | {sealed: Record<string, unknown>}} slots - slot name → content
 *   hash, or the sealed form (SEALED_SLOTS_KEY)
 * @property {ContentRollout} rollout
 */

/**
 * When a manifest's content goes live. `activateAt` is unix epoch milliseconds.
 * @typedef {{strategy: 'immediate'}
 *   | {strategy: 'scheduled', activateAt: number}
 *   | {strategy: 'staggered', activateAt: number, staggerSeconds: number}} ContentRollout
 */

/**
 * A manifest, with or without its owner's signature.
 * @typedef {Omit<ContentManifest, 'ownerSignature'> & {ownerSignature?: string}} UnsignedContentManifest
 */

/**
 * A validation failure as validateContentManifest reports it: the shared entry
 * contract, with `field` rendered and `value` not yet withheld.
 * @typedef {import('./types.js').ErrorEntryInput & {field: string}} ContentManifestEntry
 */

/**
 * @callback PushManifestEntry
 * @param {import('./types.js').PathSegment[]} path
 * @param {string} code
 * @param {string} message
 * @param {{meta?: Record<string, unknown>, value?: unknown}} [extra]
 * @returns {void}
 */

// consensus: rollout-min-lead
/**
 * Minimum lead, in seconds, between a manifest's timestamp and its activation —
 * and the minimum width of a staggered rollout window.
 *
 * CONSENSUS-FIXED: every node validates the same gossiped manifest, so this must
 * be identical everywhere — it cannot be a per-node knob, or nodes would disagree
 * on a manifest's validity. Sized at ~2x a gossip propagation tail of ~30s so
 * a scheduled/staggered rollout can actually reach every running node
 * and pre-fetch its content before activation; the catch-up pull backstops any
 * straggler that still misses the window.
 */
export const ROLLOUT_MIN_LEAD_SECONDS = 60;

// consensus: rollout-max-lead
/**
 * Upper bound on the lead between a manifest's timestamp and its activation. A content
 * rollout is a near-term operational action (flip content at the next maintenance
 * window), not a far-future schedule: a long lead needlessly holds the old content live
 * and a pending activation timer on every running node for the whole duration, and a lead
 * past the runtime timer ceiling (~24.85 days) would fire the rollout immediately. 7 days
 * covers "schedule for next week's window" with margin to spare.
 *
 * CONSENSUS-FIXED, like ROLLOUT_MIN_LEAD_SECONDS — every node validates the same gossiped
 * manifest, so it must be identical everywhere.
 */
export const ROLLOUT_MAX_LEAD_SECONDS = 604800; // 7 days

// consensus: rollout-max-stagger
/**
 * Upper bound on a staggered rollout window. Kept under the GC grace (and the
 * reconcile-tombstone horizon) so no node is still mid-rollout when a superseded
 * slot's content is reclaimed.
 */
export const ROLLOUT_MAX_STAGGER_SECONDS = 86400; // 24h

// consensus: max-manifest-slots
/**
 * Upper bound on the slots one manifest may declare.
 *
 * CONSENSUS-FIXED like the rollout bounds — every node validates the same
 * gossiped manifest, so it cannot be a per-node knob.
 *
 * Derived from what a spec can actually declare rather than picked for
 * comfort: at most 10 components, each with at most 20 mounts, so 200 is the
 * ceiling a legitimate manifest can reach. Unbounded, a manifest declaring
 * 100,000 slots validates and every receiving node canonicalizes and hashes an
 * 8.8 MB document to check one signature.
 */
export const MAX_MANIFEST_SLOTS = 200;

/**
 * The largest a content manifest may be, serialized. Above what MAX_MANIFEST_SLOTS
 * slots of the longest name and a hash take, cleartext or sealed, with the
 * manifest's other fields: a bound on the whole manifest, which its slot count
 * alone is not.
 */
export const MAX_CONTENT_MANIFEST_BYTES = 64 * 1024;

const SLOT_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const SLOT_NAME_MAX = 64;

/**
 * The one key of an encrypted app's `slots` on the wire: the slot map, sealed
 * under the app secret. `slots` holding that key alone, with an object under
 * it, is the sealed form, whatever the object holds; beside another slot the
 * name is reserved. A manifest in the sealed form is valid in every other
 * field; its slots are judged once a node opens them.
 */
export const SEALED_SLOTS_KEY = 'sealed';

/**
 * Whether a manifest's `slots` is the sealed form: the one reserved key, holding the envelope.
 *
 * @param {unknown} slots
 * @returns {boolean}
 */
export function sealedSlots(slots) {
  if (slots == null || typeof slots !== 'object' || Array.isArray(slots)) return false;
  const keys = Object.keys(slots);
  const envelope = /** @type {Record<string, unknown>} */ (slots)[SEALED_SLOTS_KEY];
  return keys.length === 1 && keys[0] === SEALED_SLOTS_KEY && envelope != null && typeof envelope === 'object' && !Array.isArray(envelope);
}
const CONTENT_HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const ROLLOUT_STRATEGIES = new Set(['immediate', 'scheduled', 'staggered']);

/**
 * The exact byte string the owner signs and every node re-derives to verify: the
 * manifest minus its own signature, key-sorted and JSON-stringified. The signer
 * (frontend) and the verifiers (FluxOS) MUST import this one function so the
 * canonical form can't drift between them. Operates on the PLAINTEXT manifest
 * (`slots` = { name: { hash } }); encrypting/decrypting the slots payload at rest
 * is the caller's concern — this only ever canonicalizes plaintext.
 *
 * @param {?UnsignedContentManifest} manifest - signed or not
 * @returns {string}
 */
export function canonicalContentManifest(manifest) {
  const { ownerSignature, ...signed } = manifest || {};
  return canonicalJson(signed);
}

/**
 * The hash a spec's `content` block names a manifest by: SHA-256 of the
 * manifest as its owner signed it, without the signature, as `sha256:<64 hex>`.
 *
 * @param {?UnsignedContentManifest} manifest - signed or not
 * @returns {string}
 */
export function contentManifestHash(manifest) {
  return `sha256:${bytesToHex(sha256(utf8ToBytes(canonicalContentManifest(manifest))))}`;
}

/**
 * The bytes a sealed slots payload is authenticated against: the manifest minus
 * the payload itself.
 *
 * `slots` is the only member that differs between the two forms of a manifest —
 * plaintext at the sealer, `{ sealed }` at the opener — so dropping it is what
 * makes this computable identically at both ends. Everything left is what the
 * ciphertext belongs to: which app, which version, when, and the rollout it was
 * sealed for.
 *
 * The owner's signature already covers all of it, and this is not a substitute
 * for verifying that. It binds a sealed payload to its cleartext half wherever
 * the manifest is read without re-verifying the signature.
 *
 * One function, imported by the sealer and the opener, for the reason
 * `canonicalContentManifest` is one: two derivations of one byte string drift,
 * and the drift shows up as a container that will not open.
 *
 * @param {?UnsignedContentManifest} manifest - either form
 * @returns {string}
 */
export function contentManifestSealAad(manifest) {
  const { slots, ...rest } = manifest || {};
  return canonicalJson(rest);
}

// Every instant in the content stack is unix epoch MILLISECONDS (Date.now()) — the
// blob-upload timestamp, the manifest timestamp, and activateAt. Durations stay in
// named seconds (staggerSeconds, the ROLLOUT_*_SECONDS lead bounds) and are converted
// to ms at the point they're compared against an instant.
/**
 * @param {unknown} v
 * @returns {boolean}
 */
function isEpochMillis(v) {
  return Number.isInteger(v) && /** @type {number} */ (v) > 0;
}

/**
 * Structural + sizing validation of a (plaintext) ContentManifest. Returns one
 * entry per failure (empty array = valid), in the shared contract every
 * validation failure in this library speaks — see errorEntry.js.
 *
 * `field` is materialised here rather than left to `ValidationError`, for the
 * same reason `mapError` materialises it: these entries are also read directly
 * by callers that never construct an error from them. One renderer means the
 * rendered form cannot disagree with the segments it came from.
 *
 * Deliberately does NOT: verify the owner signature (needs the app owner's key —
 * FluxOS does it), check version monotonicity (needs the stored prior version), or
 * check that slot names exist in the spec (needs the spec). Those depend on state
 * the manifest doesn't carry.
 *
 * @param {any} manifest - any value; its shape is what this checks
 * @returns {ContentManifestEntry[]}
 */
export function validateContentManifest(manifest) {
  /** @type {ContentManifestEntry[]} */
  const errors = [];
  /** @type {PushManifestEntry} */
  const push = (path, code, message, extra) => {
    const entry = {
      path, field: renderPath(path), code, message, ...extra,
    };
    // A field that is absent has no offending value to echo, and a `value`
    // key holding `undefined` is one a consumer has to special-case for
    // nothing — it disappears on the first JSON round-trip anyway.
    if (entry.value === undefined) delete entry.value;
    errors.push(entry);
  };

  if (manifest == null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    push([], CODES.WRONG_TYPE, 'manifest must be an object', { meta: { expected: 'object' } });
    return errors;
  }

  // Depth first, and as an error rather than a throw: this function's contract
  // is to return failures, but everything below it — the reserved-key scan,
  // canonicalContentManifest, the signature check every receiving node runs —
  // walks the manifest. A manifest nested past the bound would otherwise be
  // declared valid here and detonate at each hop that relays it.
  if (!withinMaxDepth(manifest)) {
    push([], CODES.DOCUMENT_TOO_DEEP,
      `manifest nests deeper than the maximum of ${MAX_DOCUMENT_DEPTH} levels`,
      { meta: { maxDepth: MAX_DOCUMENT_DEPTH } });
    return errors;
  }
  const manifestBytes = utf8ByteLength(JSON.stringify(manifest));
  if (manifestBytes > MAX_CONTENT_MANIFEST_BYTES) {
    push([], CODES.DOCUMENT_TOO_LARGE,
      `manifest is ${manifestBytes} bytes, above the maximum of ${MAX_CONTENT_MANIFEST_BYTES}`,
      { meta: { subject: 'content manifest', bytes: manifestBytes, maxBytes: MAX_CONTENT_MANIFEST_BYTES } });
    return errors;
  }

  // A manifest is validated here rather than by JSON Schema, so the reserved
  // names the schemas reject via `propertyNames` have to be rejected
  // explicitly. `SLOT_NAME_PATTERN` admits `constructor` and `prototype` on
  // its own. The scan already answers in segments, which is what a slot name
  // containing a dot needs — so they go straight through, unrendered.
  for (const path of findReservedKeys(manifest)) {
    push(path, CODES.RESERVED_PROPERTY_NAME, 'reserved property name');
  }

  // Absent and present-but-unusable are different failures to a caller fixing
  // the manifest, and the code is the only channel that says which.
  if (manifest.appName === undefined) {
    push(['appName'], CODES.MISSING_FIELD, 'appName is required');
  } else if (typeof manifest.appName !== 'string' || manifest.appName.length === 0) {
    push(['appName'], CODES.INVALID_VALUE, 'appName must be a non-empty string',
      { meta: { expected: 'non-empty string' }, value: manifest.appName });
  }
  // The name is a lease: once it expires anyone can register it again. The
  // identity names the one registration the manifest is for, and the owner signs
  // it, so a manifest is never valid for a later app registered under the name.
  if (manifest.identity === undefined) {
    push(['identity'], CODES.MISSING_FIELD, 'identity is required');
  } else if (typeof manifest.identity !== 'string' || manifest.identity.length === 0) {
    push(['identity'], CODES.INVALID_VALUE, 'identity must be a non-empty string',
      { meta: { expected: 'non-empty string' }, value: manifest.identity });
  }
  if (!Number.isInteger(manifest.version) || manifest.version < 1) {
    push(['version'], CODES.OUT_OF_RANGE, 'version must be an integer >= 1',
      { meta: { minimum: 1 }, value: manifest.version });
  }
  // The height at which the signer took the app: a manifest ranks by it first
  // and by version within it. 0 is a registration's first manifest, signed
  // before the registration is paid; every node reads it as the registration's
  // height and takes it from the registrant alone.
  if (manifest.ownedFrom === undefined) {
    push(['ownedFrom'], CODES.MISSING_FIELD, 'ownedFrom is required');
  } else if (!Number.isSafeInteger(manifest.ownedFrom) || manifest.ownedFrom < 0) {
    push(['ownedFrom'], CODES.OUT_OF_RANGE, 'ownedFrom must be an integer >= 0: the height the signer took the app, 0 for a registration',
      { meta: { minimum: 0 }, value: manifest.ownedFrom });
  }
  if (!isEpochMillis(manifest.timestamp)) {
    push(['timestamp'], CODES.OUT_OF_RANGE,
      'timestamp must be a positive integer (unix epoch milliseconds)',
      { meta: { minimum: 1, unit: 'epoch-milliseconds' }, value: manifest.timestamp });
  }
  if (manifest.ownerSignature === undefined) {
    push(['ownerSignature'], CODES.MISSING_FIELD, 'ownerSignature is required');
  } else if (typeof manifest.ownerSignature !== 'string' || manifest.ownerSignature.length === 0) {
    push(['ownerSignature'], CODES.INVALID_VALUE, 'ownerSignature must be a non-empty string',
      { meta: { expected: 'non-empty string' }, value: manifest.ownerSignature });
  }

  const { slots } = manifest;
  if (slots == null || typeof slots !== 'object' || Array.isArray(slots)) {
    push(['slots'], CODES.WRONG_TYPE, 'slots must be an object mapping slot name to { hash }, or the sealed form',
      { meta: { expected: 'object' } });
  } else if (!sealedSlots(slots)) {
    const names = Object.keys(slots);
    if (names.length === 0) {
      push(['slots'], CODES.OUT_OF_RANGE, 'slots must declare at least one slot',
        { meta: { count: 0, minimum: 1 } });
    }
    if (names.length > MAX_MANIFEST_SLOTS) {
      push(['slots'], CODES.OUT_OF_RANGE,
        `slots declares ${names.length} entries, above the maximum of ${MAX_MANIFEST_SLOTS}`,
        { meta: { count: names.length, maximum: MAX_MANIFEST_SLOTS } });
    }
    for (const name of names) {
      // A slot name is attacker-chosen and the pattern admits dots, so it is
      // ONE segment. Splitting or concatenating here is how `a.b.conf` would
      // become two keys that address nothing.
      if (name.length > SLOT_NAME_MAX || !SLOT_NAME_PATTERN.test(name)) {
        push(['slots', name], CODES.INVALID_VALUE,
          `invalid slot name "${name}" (must match ${SLOT_NAME_PATTERN} and be <= ${SLOT_NAME_MAX} chars)`,
          { meta: { pattern: SLOT_NAME_PATTERN.source, maxLength: SLOT_NAME_MAX }, value: name });
      } else if (name === SEALED_SLOTS_KEY) {
        push(['slots', name], CODES.RESERVED_PROPERTY_NAME,
          `"${SEALED_SLOTS_KEY}" is the key of a manifest's sealed slots and cannot name a slot`,
          { value: name });
      }
      const entry = slots[name];
      if (entry == null || typeof entry !== 'object' || !CONTENT_HASH_PATTERN.test(entry.hash)) {
        push(['slots', name, 'hash'], CODES.INVALID_VALUE,
          'each slot must carry a hash of the form sha256:<64 hex>',
          { meta: { pattern: CONTENT_HASH_PATTERN.source }, value: entry?.hash });
      }
    }
  }

  validateRollout(manifest, push);

  return errors;
}

/**
 * @param {any} manifest - an object; its rollout is what this checks
 * @param {PushManifestEntry} push
 */
function validateRollout(manifest, push) {
  const { rollout } = manifest;
  if (rollout == null || typeof rollout !== 'object' || Array.isArray(rollout)) {
    push(['rollout'], CODES.WRONG_TYPE, 'rollout must be an object with a strategy',
      { meta: { expected: 'object' } });
    return;
  }
  if (!ROLLOUT_STRATEGIES.has(rollout.strategy)) {
    push(['rollout', 'strategy'], CODES.INVALID_VALUE,
      'rollout.strategy must be one of: immediate, scheduled, staggered',
      { meta: { allowed: [...ROLLOUT_STRATEGIES] }, value: rollout.strategy });
    return;
  }

  // A field that is legal under another strategy is not an unknown field — it
  // is this strategy and that field failing to hold together, which is what
  // makes `meta.strategy` the value a caller needs and the message names.
  if (rollout.strategy === 'immediate') {
    if (rollout.activateAt != null) {
      push(['rollout', 'activateAt'], CODES.UNSUPPORTED_COMBINATION,
        'activateAt is not allowed for an immediate rollout',
        { meta: { strategy: 'immediate' }, value: rollout.activateAt });
    }
    if (rollout.staggerSeconds != null) {
      push(['rollout', 'staggerSeconds'], CODES.UNSUPPORTED_COMBINATION,
        'staggerSeconds is not allowed for an immediate rollout',
        { meta: { strategy: 'immediate' }, value: rollout.staggerSeconds });
    }
    return;
  }

  // scheduled + staggered both activate at a future instant and need the lead, bounded
  // at both ends: long enough to reach every node + pre-fetch, short enough that a
  // rollout stays a near-term action (and never overflows a node's activation timer).
  if (!isEpochMillis(rollout.activateAt)) {
    push(['rollout', 'activateAt'], CODES.OUT_OF_RANGE,
      'activateAt must be a positive integer (unix epoch milliseconds)',
      { meta: { minimum: 1, unit: 'epoch-milliseconds' }, value: rollout.activateAt });
  } else if (isEpochMillis(manifest.timestamp)) {
    // activateAt and timestamp are both epoch ms; the lead bounds are seconds
    // durations → convert to ms for the comparison.
    const leadMs = rollout.activateAt - manifest.timestamp;
    if (leadMs < ROLLOUT_MIN_LEAD_SECONDS * 1000) {
      push(['rollout', 'activateAt'], CODES.OUT_OF_RANGE,
        `activateAt must lead timestamp by at least ${ROLLOUT_MIN_LEAD_SECONDS}s so the manifest can reach every running node and pre-fetch before activation`,
        { meta: { leadMs, minimumLeadSeconds: ROLLOUT_MIN_LEAD_SECONDS }, value: rollout.activateAt });
    } else if (leadMs > ROLLOUT_MAX_LEAD_SECONDS * 1000) {
      push(['rollout', 'activateAt'], CODES.OUT_OF_RANGE,
        `activateAt must lead timestamp by at most ${ROLLOUT_MAX_LEAD_SECONDS}s (7 days) — a content rollout is a near-term action, not a far-future schedule`,
        { meta: { leadMs, maximumLeadSeconds: ROLLOUT_MAX_LEAD_SECONDS }, value: rollout.activateAt });
    }
  }

  if (rollout.strategy === 'scheduled') {
    if (rollout.staggerSeconds != null) {
      push(['rollout', 'staggerSeconds'], CODES.UNSUPPORTED_COMBINATION,
        'staggerSeconds is only allowed for a staggered rollout',
        { meta: { strategy: 'scheduled' }, value: rollout.staggerSeconds });
    }
    return;
  }

  // staggered
  if (!Number.isInteger(rollout.staggerSeconds) || rollout.staggerSeconds < ROLLOUT_MIN_LEAD_SECONDS) {
    push(['rollout', 'staggerSeconds'], CODES.OUT_OF_RANGE,
      `staggerSeconds must be an integer >= ${ROLLOUT_MIN_LEAD_SECONDS} — a window narrower than the gossip skew can't spread instances`,
      { meta: { minimum: ROLLOUT_MIN_LEAD_SECONDS }, value: rollout.staggerSeconds });
  } else if (rollout.staggerSeconds > ROLLOUT_MAX_STAGGER_SECONDS) {
    push(['rollout', 'staggerSeconds'], CODES.OUT_OF_RANGE,
      `staggerSeconds must be <= ${ROLLOUT_MAX_STAGGER_SECONDS} (24h, under the GC grace)`,
      { meta: { maximum: ROLLOUT_MAX_STAGGER_SECONDS }, value: rollout.staggerSeconds });
  }
}

/**
 * Throwing wrapper: collect every issue, then throw a single ValidationError —
 * the same instanceof-distinguishable failure the spec validators throw.
 * @param {any} manifest - any value
 * @returns {ContentManifest} the manifest, when valid
 * @throws {ValidationError} for an invalid manifest
 */
export function assertValidContentManifest(manifest) {
  const errors = validateContentManifest(manifest);
  if (errors.length > 0) throw new ValidationError(errors);
  return manifest;
}

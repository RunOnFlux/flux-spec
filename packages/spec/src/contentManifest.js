import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { canonicalJson } from './canonicalJson.js';
import { deepFreeze } from './deepFreeze.js';
import { findReservedKeys } from './reservedKeys.js';
import { withinMaxDepth, MAX_DOCUMENT_DEPTH } from './depth.js';
import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';
import { renderPath } from './errorPath.js';
import { describeValue } from './errorEntry.js';
import { utf8ByteLength } from './bytes.js';
import { DomainObject } from './DomainObject.js';
import { CryptoProvider } from './provider/CryptoProvider.js';
import { brandClass } from './identity.js';

/** @import { ContentManifestDocument, UnsignedContentManifestDocument, ContentRollout, ContentManifestEntry } from './types.js' */
/** @import { EncryptedPayload } from './provider/types.js' */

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
const SEALED_SLOTS_KEY = 'sealed';

/**
 * Whether a manifest's `slots` is the sealed form: the one reserved key, holding the envelope.
 *
 * @param {unknown} slots
 * @returns {boolean}
 */
function sealedSlots(slots) {
  if (slots == null || typeof slots !== 'object' || Array.isArray(slots)) return false;
  const keys = Object.keys(slots);
  const envelope = SEALED_SLOTS_KEY in slots ? slots[SEALED_SLOTS_KEY] : undefined;
  return keys.length === 1 && keys[0] === SEALED_SLOTS_KEY && envelope != null && typeof envelope === 'object' && !Array.isArray(envelope);
}
const CONTENT_HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const ROLLOUT_STRATEGIES = new Set(['immediate', 'scheduled', 'staggered']);

/**
 * The text the owner signs: the manifest without its signature, key-sorted.
 * @param {Record<string, unknown>} manifest
 * @returns {string}
 */
function signedText(manifest) {
  const { ownerSignature, ...signed } = manifest;
  return canonicalJson(signed);
}

/**
 * What a sealed slot list is authenticated against: the manifest without its
 * slots, the one member that differs between the plain and the sealed form, so
 * the sealer and the opener derive the same bytes. It binds the sealed list to
 * the cleartext half wherever a manifest is read without its signature being
 * checked; it is no substitute for checking it.
 * @param {Record<string, unknown>} manifest
 * @returns {Uint8Array}
 */
function sealAad(manifest) {
  const { slots, ...rest } = manifest;
  return utf8ToBytes(canonicalJson(rest));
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
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

/**
 * Structural + sizing validation of a manifest in one form. Returns one entry
 * per failure (empty array = valid), in the shared contract every validation
 * failure in this library speaks — see errorEntry.js.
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
 * @param {'unsigned'|'plain'|'sealed'} form - the plain form lists its slots; the sealed form carries them
 *   sealed; an unsigned manifest is the plain form before its owner signs it, and carries no signature
 * @returns {ContentManifestEntry[]}
 */
function manifestErrors(manifest, form) {
  /** @type {ContentManifestEntry[]} */
  const errors = [];
  /** @type {PushManifestEntry} */
  const push = (path, code, message, extra) => {
    const { value, ...rest } = extra ?? {};
    errors.push({
      path, field: renderPath(path), code, message, ...rest, ...describeValue(value),
    });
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
  if (form === 'unsigned') {
    if (manifest.ownerSignature !== undefined) {
      push(['ownerSignature'], CODES.INVALID_VALUE, 'an unsigned manifest carries no ownerSignature',
        { value: manifest.ownerSignature });
    }
  } else if (manifest.ownerSignature === undefined) {
    push(['ownerSignature'], CODES.MISSING_FIELD, 'ownerSignature is required');
  } else if (typeof manifest.ownerSignature !== 'string' || manifest.ownerSignature.length === 0) {
    push(['ownerSignature'], CODES.INVALID_VALUE, 'ownerSignature must be a non-empty string',
      { meta: { expected: 'non-empty string' }, value: manifest.ownerSignature });
  }

  const { slots } = manifest;
  if (slots == null || typeof slots !== 'object' || Array.isArray(slots)) {
    push(['slots'], CODES.WRONG_TYPE, 'slots must be an object mapping slot name to { hash }, or the sealed form',
      { meta: { expected: 'object' } });
  } else if (sealedSlots(slots)) {
    if (form !== 'sealed') {
      push(['slots'], CODES.INVALID_VALUE, 'a plain manifest lists its slots; these are sealed', { meta: { form } });
    }
  } else if (form === 'sealed') {
    push(['slots'], CODES.INVALID_VALUE, `a sealed manifest carries its slots sealed, under "${SEALED_SLOTS_KEY}" alone`,
      { meta: { form } });
  } else {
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
 * @param {unknown} manifest
 * @param {'unsigned'|'plain'|'sealed'} form
 * @returns {ContentManifestDocument}
 * @throws {ValidationError} naming every rule it breaks
 */
function readForm(manifest, form) {
  const errors = manifestErrors(manifest, form);
  if (errors.length > 0) throw new ValidationError(errors);
  return /** @type {ContentManifestDocument} */ (structuredClone(manifest));
}

/**
 * The fields every form of a manifest holds in the clear.
 * @template {UnsignedContentManifestDocument} D - the document it holds
 */
class ContentManifestBase extends DomainObject {
  /** @type {D} */
  #doc;

  /** @param {D} doc - as `from` has read it */
  constructor(doc) {
    super();
    this.#doc = deepFreeze(doc);
    Object.freeze(this);
  }

  /** @returns {string} */
  get appName() { return this.#doc.appName; }

  /** @returns {string} the app's identity, so the manifest is never valid for a later app of the same name */
  get identity() { return this.#doc.identity; }

  /** @returns {number} from 1 */
  get version() { return this.#doc.version; }

  /** @returns {number} the height the signer took the app; 0 for a registration's first manifest */
  get ownedFrom() { return this.#doc.ownedFrom; }

  /** @returns {number} unix epoch milliseconds */
  get timestamp() { return this.#doc.timestamp; }

  /** @returns {Readonly<ContentRollout>} */
  get rollout() { return this.#doc.rollout; }

  /** @returns {D} the manifest as it travels and is stored */
  serialize() { return structuredClone(this.#doc); }

  /** @returns {D} */
  toCanonical() { return this.serialize(); }

  /** @returns {Readonly<D>} */
  _doc() { return this.#doc; }
}

/**
 * A content manifest in its plain form: the content each of an app's slots
 * holds, by hash, signed by the app's owner. Read through `from`.
 * @extends {ContentManifestBase<ContentManifestDocument>}
 */
export class ContentManifest extends ContentManifestBase {
  /**
   * Read a plain manifest, refusing one that breaks any rule or carries its
   * slots sealed.
   *
   * @param {unknown} manifest
   * @returns {ContentManifest}
   * @throws {ValidationError} naming every rule it breaks
   */
  static from(manifest) {
    return new ContentManifest(readForm(manifest, 'plain'));
  }

  /** @returns {string} */
  get ownerSignature() { return this._doc().ownerSignature; }

  /** @returns {Readonly<Record<string, {hash: string}>>} slot name → the hash of the content it holds */
  get slots() { return /** @type {Readonly<Record<string, {hash: string}>>} */ (this._doc().slots); }

  /** @returns {string} the exact text the owner signs: the manifest without its signature, key-sorted */
  get signedText() { return signedText(this._doc()); }

  /** @returns {string} what a spec's `content` block names it by: SHA-256 of `signedText`, as `sha256:<64 hex>` */
  get hash() { return `sha256:${bytesToHex(sha256(utf8ToBytes(this.signedText)))}`; }

  /**
   * This manifest with its slots sealed under the app's secret, as a private
   * app's manifest travels.
   *
   * @param {CryptoProvider} provider - the app's
   * @returns {Promise<SealedContentManifest>}
   */
  async seal(provider) {
    if (!(provider instanceof CryptoProvider)) throw new TypeError('ContentManifest.seal: a manifest is sealed by a CryptoProvider');
    const doc = this.serialize();
    const sealed = await provider.encrypt(utf8ToBytes(JSON.stringify(doc.slots)), sealAad(doc));
    return SealedContentManifest.from({ ...doc, slots: { [SEALED_SLOTS_KEY]: sealed } });
  }

  /**
   * @param {ContentManifest} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof ContentManifest && this.signedText === other.signedText
      && this.ownerSignature === other.ownerSignature;
  }
}

/**
 * A content manifest with its slots sealed under the app's secret, as a
 * private app's manifest travels and is stored. Every other field is in the
 * clear; the slots, and the hash the owner signed, are the opened manifest's.
 * @extends {ContentManifestBase<ContentManifestDocument>}
 */
export class SealedContentManifest extends ContentManifestBase {
  /**
   * Read a sealed manifest, refusing one that breaks any rule or lists its
   * slots in the clear.
   *
   * @param {unknown} manifest
   * @returns {SealedContentManifest}
   * @throws {ValidationError} naming every rule it breaks
   */
  static from(manifest) {
    return new SealedContentManifest(readForm(manifest, 'sealed'));
  }

  /** @returns {string} */
  get ownerSignature() { return this._doc().ownerSignature; }

  /**
   * The plain manifest, its slots opened with the app's secret.
   *
   * @param {CryptoProvider} provider - the app's
   * @returns {Promise<ContentManifest>}
   * @throws {ValidationError} when the opened slots break a rule
   */
  async open(provider) {
    if (!(provider instanceof CryptoProvider)) throw new TypeError('SealedContentManifest.open: a manifest is opened by a CryptoProvider');
    const doc = this.serialize();
    const envelope = /** @type {EncryptedPayload} */ (Reflect.get(doc.slots, SEALED_SLOTS_KEY));
    const plaintext = await provider.decrypt(envelope, sealAad(doc));
    return ContentManifest.from({ ...doc, slots: JSON.parse(new TextDecoder().decode(plaintext)) });
  }

  /**
   * @param {SealedContentManifest} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof SealedContentManifest && canonicalJson(this._doc()) === canonicalJson(other._doc());
  }
}

/**
 * A plain content manifest before its owner signs it: what an owner's tooling
 * builds, asks for the text to sign, and signs. Read through `from`.
 * @extends {ContentManifestBase<UnsignedContentManifestDocument>}
 */
export class UnsignedContentManifest extends ContentManifestBase {
  /**
   * Read a manifest its owner has yet to sign, refusing one that breaks any
   * other rule, carries its slots sealed, or already carries a signature.
   *
   * @param {unknown} manifest
   * @returns {UnsignedContentManifest}
   * @throws {ValidationError} naming every rule it breaks
   */
  static from(manifest) {
    const { ownerSignature, ...unsigned } = readForm(manifest, 'unsigned');
    return new UnsignedContentManifest(unsigned);
  }

  /** @returns {Readonly<Record<string, {hash: string}>>} slot name → the hash of the content it holds */
  get slots() { return /** @type {Readonly<Record<string, {hash: string}>>} */ (this._doc().slots); }

  /** @returns {string} the exact text the owner signs, key-sorted */
  get signedText() { return signedText(this._doc()); }

  /** @returns {string} the hash the signed manifest will have */
  get hash() { return `sha256:${bytesToHex(sha256(utf8ToBytes(this.signedText)))}`; }

  /**
   * This manifest with its owner's signature over `signedText`.
   *
   * @param {string} ownerSignature
   * @returns {ContentManifest}
   * @throws {ValidationError} for a signature that is not a non-empty string
   */
  signed(ownerSignature) {
    return ContentManifest.from({ ...this.serialize(), ownerSignature });
  }

  /**
   * @param {UnsignedContentManifest} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof UnsignedContentManifest && this.signedText === other.signedText;
  }
}

/**
 * A manifest in whichever form it travels: plain, or with its slots sealed.
 *
 * @param {unknown} manifest
 * @returns {ContentManifest|SealedContentManifest}
 * @throws {ValidationError} naming every rule it breaks
 */
export function contentManifestFrom(manifest) {
  const slots = manifest !== null && typeof manifest === 'object' ? Reflect.get(manifest, 'slots') : undefined;
  return sealedSlots(slots) ? SealedContentManifest.from(manifest) : ContentManifest.from(manifest);
}

brandClass(ContentManifest, 'ContentManifest');
brandClass(SealedContentManifest, 'SealedContentManifest');
brandClass(UnsignedContentManifest, 'UnsignedContentManifest');

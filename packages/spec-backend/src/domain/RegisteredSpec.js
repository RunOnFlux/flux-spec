import { SealedSpecBase } from './SealedSpecBase.js';
import { deserializeSpec } from './deserializeSpec.js';
import {
  readFields, required, optional, orNull, isString, isText, isInteger, isNumber,
} from '../provider/fieldChecks.js';

/** @import { FluxAppSpecBase, TermExpiry } from '@runonflux/flux-spec' */
/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { StoredSpec } from '../types.js' */
/** @import { RegisteredSpecFields } from './types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/**
 * RegisteredSpec — the current state of a deployed app on the network.
 *
 * One entry per app name in globalAppsInformation. A materialized view
 * derived from replaying app events in height order.
 *
 * Contains a FluxAppSpecBase instance (non-encrypted) or a SealedSpecBase
 * instance (encrypted) plus the hash and height linking back to the originating
 * app event.
 *
 * registeredAt is null for v1-v8 (explicit, not undefined). v9 needs it
 * for time-based TTL expiration. v1-v8 use height + expire (block-based).
 */

/**
 * The fields a RegisteredSpec stores beside its spec's, in a stored record
 * that holds both flat. The record writes exactly these in serialize() and takes
 * exactly these off in deserialize(), so the spec classes only ever see their
 * own fields. No spec field of any version shares a name with one of these.
 */
export const REGISTERED_FIELDS = Object.freeze(/** @type {const} */ ([
  'hash', 'height', 'registeredAt', 'contentHash', 'identity', 'uuid',
]));

/**
 * A registered spec's own fields, as a stored record holds them beside the spec's.
 * @typedef {Omit<RegisteredSpecFields, 'spec'>} RegisteredOwnFields
 */

/**
 * The check for each of a registered spec's own fields in a stored record.
 * @type {FieldChecks<RegisteredOwnFields>}
 */
export const REGISTERED_CHECKS = Object.freeze({
  hash: required(isText),
  height: required(isInteger),
  registeredAt: optional(orNull(isNumber)),
  contentHash: optional(orNull(isString)),
  identity: optional(orNull(isString)),
  uuid: optional(orNull(isString)),
});

export class RegisteredSpec {
  /** @type {StoredSpec} */
  #spec;
  /** @type {string} */
  #hash;
  /** @type {?string} */
  #contentHash;
  /** @type {number} */
  #height;
  /** @type {?number} */
  #registeredAt;
  /** @type {?string} */
  #identity;
  /** @type {?string} */
  #uuid;

  /**
   * @param {RegisteredSpecFields} opts
   */
  constructor({
    spec, hash, height, registeredAt = null, contentHash = null, identity = null, uuid = null,
  }) {
    this.#spec = spec;
    this.#hash = hash;
    this.#height = height;
    this.#registeredAt = registeredAt;
    this.#contentHash = contentHash;
    this.#identity = identity;
    this.#uuid = uuid;
    Object.freeze(this);
  }

  /**
   * Create from an AppEvent's projection.
   *
   * @param {RegisteredSpecFields} eventData
   * @returns {RegisteredSpec}
   */
  static fromEvent(eventData) {
    return new RegisteredSpec({
      spec: eventData.spec,
      hash: eventData.hash,
      height: eventData.height,
      registeredAt: eventData.registeredAt ?? null,
      contentHash: eventData.contentHash ?? null,
      identity: eventData.identity ?? null,
      uuid: eventData.uuid ?? null,
    });
  }

  /**
   * Create from a stored record: the spec's fields and REGISTERED_FIELDS, flat.
   * A store's own fields (a document id, a key it adds) are the store's to take
   * off before this is called; anything left besides these two sets reaches the
   * spec class, which refuses what it does not own.
   *
   * The spec is judged at the record's own height, on the chain given.
   *
   * @param {object} doc - A record as serialize() wrote it
   * @param {{chain?: Chain|undefined}} [context] - the chain the record is on, which a v1-v8 record's door requires
   * @returns {RegisteredSpec}
   */
  static deserialize(doc, context = {}) {
    /** @param {string} key */
    const isOwn = (key) => REGISTERED_FIELDS.some((known) => known === key);
    const own = readFields(doc, REGISTERED_CHECKS, REGISTERED_FIELDS, 'RegisteredSpec: a stored record');
    const specDoc = Object.fromEntries(Object.entries(doc).filter(([key]) => !isOwn(key)));
    return new RegisteredSpec({
      spec: deserializeSpec(specDoc, { chain: context.chain, height: own.height }),
      hash: own.hash,
      height: own.height,
      registeredAt: own.registeredAt ?? null,
      contentHash: own.contentHash ?? null,
      identity: own.identity ?? null,
      uuid: own.uuid ?? null,
    });
  }

  // ── Getters ─────────────────────────────────────────────────────────

  get spec() { return this.#spec; }
  /** The chain the spec was checked against; null for a version that reads no height. */
  get chain() { return this.#spec.chain; }
  get hash() { return this.#hash; }
  get contentHash() { return this.#contentHash; }
  get height() { return this.#height; }
  get registeredAt() { return this.#registeredAt; }
  get identity() { return this.#identity; }
  get uuid() { return this.#uuid; }
  get name() { return this.#spec.name; }
  get version() { return this.#spec.version; }
  get owner() { return this.#spec.owner; }
  get placement() { return this.#spec.placement; }

  /**
   * Whether this spec is encrypted.
   * @returns {boolean}
   */
  get isEncrypted() {
    return this.#spec instanceof SealedSpecBase;
  }

  /**
   * Names of the apps this app shares a docker network with (its
   * network-bearing dependencies edges) — the SEALED vantage: the plaintext
   * names for a readable spec, an empty list for a still-encrypted spec whose
   * edges live in the ciphertext (unreadable without decrypting on this
   * node). A caller needing an encrypted app's real links must cross into the
   * decrypted view first (DeploymentSpec.linkedApps, or the node-side
   * deploymentProvider bridge that decrypts then reads this same accessor on
   * the cleartext spec).
   * @returns {string[]}
   */
  linkedAppNames() {
    return this.#spec instanceof SealedSpecBase ? [] : this.#spec.linkedAppNames();
  }

  /**
   * How big this app is, from whichever vantage this entry happens to hold —
   * summed from components for a readable spec, read from the cleartext summary
   * for a sealed v9 one, and null for a sealed v8 one, whose format carries no
   * summary at all.
   *
   * Unlike linkedAppNames() this needs no decrypt bridge: judging fitness
   * without unsealing is exactly what the cleartext summary is for, which is
   * what lets a node screen candidates before committing to decrypt one.
   * A null answer means "I cannot tell from here", not "nothing".
   *
   * @returns {import('@runonflux/flux-spec').ResourceTotals|null}
   */
  resourceTotals() {
    return this.#spec.resourceTotals();
  }

  /**
   * What this app uses beyond its resources — from the spec itself when it is
   * readable, from the cleartext summary when it is sealed. Null means "I
   * cannot tell from here".
   *
   * @returns {import('@runonflux/flux-spec').FeatureSummary|null}
   */
  featureSummary() {
    return this.#spec.featureSummary();
  }

  /**
   * Whether this app may only be placed on an attested ArcaneOS node. True
   * for every encrypted spec — only Arcane can unseal it, which also hides
   * any features inside from this sealed vantage — and for a cleartext spec
   * using any Arcane-requiring feature (see ARCANE_REQUIRING_FIELDS in
   * FluxAppSpecV9). Pre-v9 specs carry none of these features.
   * @returns {boolean}
   */
  requiresArcane() {
    if (this.isEncrypted) return true;
    const spec = /** @type {{arcaneRequiredFeatures?: () => string[]}} */ (this.#spec);
    return typeof spec.arcaneRequiredFeatures === 'function'
      && spec.arcaneRequiredFeatures().length > 0;
  }

  // ── Expiration (v1-v8: block-based with PON fork, v9: time-based) ──

  /**
   * Check if this app has expired.
   *
   * Both arguments are always available to the caller (FluxOS has the
   * chain state). The method uses whichever is relevant for the version:
   * v1-v8 uses currentHeight, v9 uses tipBlockTime + registeredAt.
   *
   * @param {number} tipBlockTime - Unix timestamp of the tip block
   * @param {number} currentHeight - Current blockchain height
   * @returns {boolean}
   */
  isExpired(tipBlockTime, currentHeight) {
    return this.#spec.isExpired(
      { registeredAt: this.#registeredAt, height: this.#height },
      { tipBlockTime, currentHeight },
    );
  }

  /**
   * Where this app's paid term ends: `{ height }` or `{ time }`, whichever its
   * version measures, the end `isExpired` compares the chain's clock against.
   * @returns {TermExpiry}
   */
  expiresAt() {
    return this.#spec.expiresAt({ registeredAt: this.#registeredAt, height: this.#height });
  }

  /**
   * The owner generation records the spec stands on, by role, or null.
   * @returns {?import('@runonflux/flux-spec').V9Grants}
   */
  get grants() { return /** @type {{grants?: ?import('@runonflux/flux-spec').V9Grants}} */ (this.#spec).grants ?? null; }

  /**
   * The length of this app's current term in seconds, whatever its version.
   * @returns {number}
   */
  termSeconds() {
    return this.#spec.termSeconds({ registeredAt: this.#registeredAt, height: this.#height });
  }

  /**
   * When this app's paid term ends, as a time in seconds: a v9 term from its
   * `registeredAt` and ttl, a v1-v8 term at its end height's block time, read
   * through `blockTimeAt` once that height is mined and projected from the tip
   * before.
   *
   * @param {number} tipBlockTime
   * @param {number} currentHeight
   * @param {function(number): (number|Promise<number>)} [blockTimeAt]
   * @returns {number|Promise<number>} a promise when the end height's block time is read through `blockTimeAt`
   */
  termEndTime(tipBlockTime, currentHeight, blockTimeAt) {
    return this.#spec.termEndTime(
      { registeredAt: this.#registeredAt, height: this.#height },
      { tipBlockTime, currentHeight, blockTimeAt },
    );
  }

  /**
   * Seconds of this app's current term left; 0 once it has expired. Takes both
   * clocks, as `isExpired` does.
   *
   * @param {number} tipBlockTime - Unix timestamp of the tip block
   * @param {number} currentHeight - Current blockchain height
   * @returns {number}
   */
  remainingSeconds(tipBlockTime, currentHeight) {
    return this.#spec.remainingSeconds(
      { registeredAt: this.#registeredAt, height: this.#height },
      { tipBlockTime, currentHeight },
    );
  }

  /**
   * v9 only: whether this is a cancellation (ttl === 0).
   * @returns {boolean}
   */
  isCancelled() {
    return this.#spec.version >= 9 && this.#spec.ttl === 0;
  }

  /**
   * The block height at which this app expires, on the spec's chain; null for a
   * v9 app, whose term ends at a time.
   *
   * @returns {?number}
   */
  get expiresAtHeight() {
    if (this.#spec.version >= 9) return null;
    return this.expiresAt().height ?? null;
  }

  // ── Serialization ───────────────────────────────────────────────────

  /**
   * Returns a plain object representation (spec fields + hash + height).
   * @returns {import('@runonflux/flux-spec').SpecBlob}
   */
  serialize() {
    /** @type {import('@runonflux/flux-spec').SpecBlob & {registeredAt?: number, contentHash?: string, identity?: string, uuid?: string}} */
    const doc = this.#spec.serialize();
    doc.hash = this.#hash;
    doc.height = this.#height;
    if (this.#registeredAt !== null) {
      doc.registeredAt = this.#registeredAt;
    }
    if (this.#contentHash !== null) {
      doc.contentHash = this.#contentHash;
    }
    if (this.#identity !== null) {
      doc.identity = this.#identity;
    }
    if (this.#uuid !== null) {
      doc.uuid = this.#uuid;
    }
    return doc;
  }
}

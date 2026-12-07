/**
 * The fields a content manifest record stores: which manifest it is, who the
 * node found signed it, the gossip body it travels in, and the node's facts
 * about holding it.
 */
export const MANIFEST_RECORD_FIELDS = Object.freeze(/** @type {const} */ ([
  'identity', 'hash', 'version', 'ownedFrom', 'signer', 'data', 'envelope', 'applied', 'receivedAt', 'expireAt',
]));

import { contentManifestFrom, ValidationError } from '@runonflux/flux-spec';
import {
  readRecord, required, optional, orNull, isText, isBoolean, isDate, isObject,
} from '../provider/fieldChecks.js';

/** @import { StoredContentManifestFields } from './types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */
/** @import { StoredContentManifestRecord } from './types.js' */
/** @import { ManifestBody } from './types.js' */
/** @import { ManifestBroadcast } from './types.js' */
/** @import { ManifestRank } from './types.js' */

/**
 * @param {unknown} value
 * @param {string} what
 * @returns {asserts value is string}
 */
function assertNonEmptyString(value, what) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`StoredContentManifest: ${what} is a non-empty string`);
}

/**
 * @param {unknown} value
 * @param {string} what
 * @returns {asserts value is number}
 */
function assertNonNegativeInteger(value, what) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error(`StoredContentManifest: ${what} is a non-negative integer`);
}

/** @param {unknown} value @returns {value is number} */
const isCount = (value) => typeof value === 'number' && Number.isInteger(value) && value >= 0;
/**
 * Whether a value is a content manifest in either form, as `contentManifestFrom` reads one.
 * @param {unknown} value
 * @returns {value is import('@runonflux/flux-spec').ContentManifestDocument}
 */
export function isContentManifestDocument(value) {
  try {
    contentManifestFrom(value);
    return true;
  } catch (error) {
    if (ValidationError.isValidationError(error)) return false;
    throw error;
  }
}

/** @param {unknown} value @returns {value is ManifestBody} */
const isBody = (value) => isObject(value) && isContentManifestDocument(value['manifest'])
  && (value['appName'] === undefined || typeof value['appName'] === 'string');

/**
 * The check for each field of a stored content manifest record.
 * @type {FieldChecks<StoredContentManifestRecord>}
 */
export const MANIFEST_CHECKS = Object.freeze({
  identity: required(isText),
  hash: required(isText),
  version: required(isCount),
  ownedFrom: required(isCount),
  signer: required(orNull(isText)),
  data: required(isBody),
  envelope: optional(isObject),
  applied: required(isBoolean),
  receivedAt: optional(isDate),
  expireAt: optional(isDate),
});

/**
 * One manifest a node holds for an app: the manifest as it travels, the owner
 * whose signature the node found over it (null while it is held for an app the
 * node has not listed), and whether this node delivered its content to the
 * app. Keyed by the app identity and the manifest's hash.
 */
export class StoredContentManifest {
  /** @type {string} */
  #identity;
  /** @type {string} */
  #hash;
  /** @type {number} */
  #version;
  /** @type {number} */
  #ownedFrom;
  /** @type {?string} */
  #signer;
  /** @type {ManifestBody} */
  #data;
  /** @type {?Record<string, unknown>} */
  #envelope;
  /** @type {boolean} */
  #applied;
  /** @type {?Date} */
  #receivedAt;
  /** @type {?Date} */
  #expireAt;

  /**
   * The record a stored form holds.
   * @param {unknown} doc
   * @returns {StoredContentManifest}
   */
  static deserialize(doc) {
    if (!isObject(doc)) throw new Error('ContentManifest: a record is an object');
    const stored = readRecord(doc, MANIFEST_CHECKS, typeof doc['hash'] === 'string' ? `StoredContentManifest ${doc['hash']}` : 'ContentManifest');
    return new StoredContentManifest({
      identity: stored.identity,
      hash: stored.hash,
      version: stored.version,
      ownedFrom: stored.ownedFrom,
      signer: stored.signer,
      data: stored.data,
      envelope: stored.envelope ?? null,
      applied: stored.applied,
      receivedAt: stored.receivedAt ?? null,
      expireAt: stored.expireAt ?? null,
    });
  }

  /**
   * @param {StoredContentManifestFields} fields
   */
  constructor({
    identity, hash, version, ownedFrom, signer = null, data, envelope = null, applied = false, receivedAt = null, expireAt = null,
  }) {
    assertNonEmptyString(identity, 'the identity');
    assertNonEmptyString(hash, 'the hash');
    assertNonNegativeInteger(version, `${hash}: the version`);
    assertNonNegativeInteger(ownedFrom, `${hash}: ownedFrom`);
    if (signer !== null) assertNonEmptyString(signer, `${hash}: the signer`);
    if (!isObject(data) || !isObject(data.manifest)) throw new Error(`StoredContentManifest ${hash}: the data carries the manifest`);
    if (envelope !== null && !isObject(envelope)) throw new Error(`StoredContentManifest ${hash}: an envelope is an object`);
    this.#identity = identity;
    this.#hash = hash;
    this.#version = version;
    this.#ownedFrom = ownedFrom;
    this.#signer = signer;
    this.#data = structuredClone(data);
    this.#envelope = envelope === null ? null : structuredClone(envelope);
    this.#applied = applied === true;
    this.#receivedAt = receivedAt;
    this.#expireAt = expireAt;
  }

  get identity() { return this.#identity; }

  get hash() { return this.#hash; }

  get version() { return this.#version; }

  get ownedFrom() { return this.#ownedFrom; }

  /** @returns {string|null} the owner whose signature the node found over the manifest */
  get signer() { return this.#signer; }

  /** @returns {ManifestBody} the gossip body the manifest travels in */
  get data() { return structuredClone(this.#data); }

  /** @returns {?Record<string, unknown>} the node broadcast's signature facts, when it arrived in one */
  get envelope() { return this.#envelope === null ? null : structuredClone(this.#envelope); }

  /** Whether this node delivered the manifest's content to the app. */
  get applied() { return this.#applied; }

  get receivedAt() { return this.#receivedAt; }

  /** @returns {?Date} when a held record expires; null on a resolved one */
  get expireAt() { return this.#expireAt; }

  /** @returns {string|null} the app name the body names */
  get appName() { return typeof this.#data.appName === 'string' ? this.#data.appName : null; }

  /** @returns {import('@runonflux/flux-spec').ContentManifest|import('@runonflux/flux-spec').SealedContentManifest} the manifest, in the form it travels */
  get manifest() { return contentManifestFrom(this.#data.manifest); }

  /** Whether the node found an owner's signature over the manifest. */
  get isResolved() { return this.#signer !== null; }

  /** Whether the manifest arrived in a node broadcast the node can re-serve. */
  get isServable() { return this.#envelope !== null; }

  /**
   * The rank the ordering rule reads: the ownership height, then the version within it.
   * @returns {ManifestRank}
   */
  rank() {
    return { ownedFrom: this.#ownedFrom, version: this.#version };
  }

  /**
   * The node broadcast the manifest arrived in, rebuilt to re-serve; null when
   * it arrived in none.
   * @returns {?ManifestBroadcast}
   */
  broadcast() {
    if (this.#envelope === null) return null;
    return { ...structuredClone(this.#envelope), data: structuredClone(this.#data) };
  }

  /**
   * The stored form.
   * @returns {StoredContentManifestRecord}
   */
  serialize() {
    return {
      identity: this.#identity,
      hash: this.#hash,
      version: this.#version,
      ownedFrom: this.#ownedFrom,
      signer: this.#signer,
      data: structuredClone(this.#data),
      ...(this.#envelope === null ? {} : { envelope: structuredClone(this.#envelope) }),
      applied: this.#applied,
      ...(this.#receivedAt === null ? {} : { receivedAt: this.#receivedAt }),
      ...(this.#expireAt === null ? {} : { expireAt: this.#expireAt }),
    };
  }
}

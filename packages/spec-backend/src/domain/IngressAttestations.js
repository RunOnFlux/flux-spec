import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import {
  required, optional, isString, isNumber, isInteger, isDate, isObject,
} from '../provider/fieldChecks.js';

/** @import { StorageIndex } from '../provider/types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */
/** @import { IngressAttestationFields } from '../event/types.js' */

/**
 * A stored attestation: the record as its node signed it, the reconcile bucket
 * its identity falls in, and, while the message it attests to is unconfirmed,
 * the instant it is dropped.
 * @typedef {IngressAttestationFields & {bucket: number, expireAt?: Date}} StoredIngressAttestation
 */

/** The fields a stored attestation holds that are the store's, not the record's. */
const STORE_FIELDS = Object.freeze(['bucket', 'expireAt']);

/** @type {FieldChecks<StoredIngressAttestation>} */
const CHECKS = Object.freeze({
  hash: required(isString),
  observedAt: required(isNumber),
  node: required(isString),
  sealed: required(/** @type {(value: unknown) => value is IngressAttestationFields['sealed']} */ (isObject)),
  signature: required(isString),
  bucket: required(isInteger),
  expireAt: optional(isDate),
});

/**
 * @param {StoredIngressAttestation} stored
 * @returns {IngressAttestationFields}
 */
function recordOf(stored) {
  /** @type {Record<string, unknown>} */
  const record = { ...stored };
  for (const field of STORE_FIELDS) delete record[field];
  return /** @type {IngressAttestationFields} */ (record);
}

/**
 * The ingress attestations a node holds: one record per app message hash and
 * ingress node (IngressAttestation), stored through a StorageProvider with
 * the reconcile bucket its identity falls in. An attestation of a message not
 * yet confirmed holds an `expireAt` and is dropped then; confirming the
 * message keeps its attestations. A syncing peer is served confirmed ones only.
 */
export class IngressAttestations {
  /** @type {string} */
  static STORE = 'ingressAttestations';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['hash', 'node'], unique: true },
    { fields: ['hash'] },
    { fields: ['bucket', 'expireAt'] },
    // an attestation of a message never confirmed goes at its expireAt
    { fields: ['expireAt'], expireAfterSeconds: 0 },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<StoredIngressAttestation>} */
  #records;

  /**
   * @param {StorageProvider} provider
   * @param {{onUnreadable?: ((stored: object, error: Error) => void)|undefined}} [options]
   *   `onUnreadable` is told of each stored record that fails its checks, which is left out
   */
  constructor(provider, options = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('IngressAttestations requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, IngressAttestations.STORE, CHECKS, options.onUnreadable ?? (() => {}));
  }

  /** Creates the indexes the store's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(IngressAttestations.STORE, IngressAttestations.INDEXES);
  }

  /**
   * Stores an attestation once per hash and node; one already held stays as it is.
   *
   * @param {IngressAttestationFields} record - a verified attestation
   * @param {{bucket: number, expireAt?: ?Date}} placement - its reconcile bucket,
   *   and for a message not yet confirmed, when it is dropped
   * @returns {Promise<boolean>} whether it was added
   */
  async add(record, { bucket, expireAt = null }) {
    if (!isString(record?.hash) || !isString(record.node) || record.hash === '' || record.node === '') {
      throw new Error('IngressAttestations: an attestation names its message (hash) and node');
    }
    if (!Number.isInteger(bucket) || (expireAt !== null && !(expireAt instanceof Date))) {
      throw new Error('IngressAttestations: an attestation is stored in a bucket (an integer), with an expireAt Date or none');
    }
    const add = { ...record, bucket, ...(expireAt === null ? {} : { expireAt }) };
    return (await this.#provider.addOrSet(IngressAttestations.STORE, [{ query: { hash: record.hash, node: record.node }, add }])) === 1;
  }

  /**
   * Keeps every attestation of a message: its hash is confirmed.
   *
   * @param {string} hash
   * @returns {Promise<number>} how many attestations it holds
   */
  async confirm(hash) {
    return this.#provider.update(IngressAttestations.STORE, { hash: String(hash) }, { unset: ['expireAt'] });
  }

  /**
   * Every attestation of a message, as its node signed it.
   *
   * @param {string} hash
   * @returns {Promise<IngressAttestationFields[]>}
   */
  async byHash(hash) {
    return (await this.#records.find({ hash: String(hash) })).map(recordOf);
  }

  /**
   * The confirmed attestations in the reconcile buckets named, as their nodes
   * signed them: what a syncing peer is served.
   *
   * @param {readonly number[]} buckets
   * @returns {Promise<IngressAttestationFields[]>}
   */
  async confirmedIn(buckets) {
    return (await this.#records.find({ bucket: { in: [...buckets] }, expireAt: { exists: false } })).map(recordOf);
  }

  /**
   * The identities of the attestations held, confirmed or not: of one bucket,
   * or of every bucket when none is named.
   *
   * @param {?number} [bucket]
   * @returns {Promise<Array<{hash: string, node: string}>>}
   */
  async identities(bucket = null) {
    return this.#records.find(bucket === null ? {} : { bucket }, { fields: ['hash', 'node'], required: ['hash', 'node'] });
  }
}

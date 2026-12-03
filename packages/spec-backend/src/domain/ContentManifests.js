import { ContentManifest } from './ContentManifest.js';
import { StorageProvider } from '../provider/StorageProvider.js';

const RESOLVED = Object.freeze({ signer: { ne: null } });

/** @typedef {import('./types.js').ContentManifestFields} ContentManifestFields */
/** @typedef {import('./types.js').ContentManifestRecord} ContentManifestRecord */
/** @typedef {import('./types.js').ManifestBody} ManifestBody */
/** @typedef {import('./types.js').ManifestBroadcast} ManifestBroadcast */
/** @typedef {import('./types.js').ManifestRank} ManifestRank */

/**
 * @param {unknown} identity
 * @param {unknown} hash
 * @returns {{identity: string, hash: string}}
 */
function keyOf(identity, hash) {
  if (typeof identity !== 'string' || identity.length === 0) throw new Error('ContentManifests: an identity is a non-empty string');
  if (typeof hash !== 'string' || hash.length === 0) throw new Error('ContentManifests: a hash is a non-empty string');
  return { identity, hash };
}

/**
 * The content manifests a node holds: one ContentManifest per manifest, keyed
 * by the app identity and the manifest's hash, stored through a
 * StorageProvider. A record is resolved once the node found an owner's
 * signature over it; until then it is held, with an expiry the host enforces,
 * for an app the node has not listed. Which record an app stands on is the
 * reader's rule over the records of its identity.
 */
export class ContentManifests {
  /** @type {string} */
  static STORE = 'contentManifests';

  /** @type {ReadonlyArray<{fields: string[], unique?: boolean}>} */
  static INDEXES = Object.freeze([
    { fields: ['identity', 'hash'], unique: true },
    { fields: ['identity'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {(stored: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{ onUnreadable?: (stored: object, error: Error) => void }} [options]
   *   told of each stored record that cannot be read; the record is left out
   */
  constructor(provider, { onUnreadable = () => {} } = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('ContentManifests requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#onUnreadable = onUnreadable;
  }

  /**
   * The record as the collection stores it.
   * @param {ContentManifest} record
   * @returns {ContentManifestRecord}
   */
  static toStored(record) {
    return record.serialize();
  }

  /**
   * The record a stored form holds.
   * @param {object} stored
   * @returns {ContentManifest}
   */
  static fromStored(stored) {
    return ContentManifest.deserialize(stored);
  }

  /**
   * @param {?object} stored
   * @returns {?ContentManifest}
   */
  #read(stored) {
    if (!stored) return null;
    try {
      return ContentManifests.fromStored(stored);
    } catch (error) {
      this.#onUnreadable(stored, /** @type {Error} */ (error));
      return null;
    }
  }

  /**
   * @param {Record<string, unknown>} query
   * @param {Parameters<StorageProvider['find']>[2]} [options]
   * @returns {Promise<ContentManifest[]>}
   */
  async #find(query, options) {
    const stored = await this.#provider.find(ContentManifests.STORE, query, options);
    return stored.map((s) => this.#read(s)).filter((record) => record !== null);
  }

  /** Creates the indexes the collection's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(ContentManifests.STORE, ContentManifests.INDEXES);
  }

  /**
   * Every record held for an app identity.
   * @param {string} identity
   * @returns {Promise<ContentManifest[]>}
   */
  async byIdentity(identity) {
    if (typeof identity !== 'string' || identity.length === 0) throw new Error('ContentManifests: an identity is a non-empty string');
    return this.#find({ identity });
  }

  /**
   * One record, by the app identity and the manifest's hash.
   * @param {string} identity
   * @param {string} hash
   * @returns {Promise<ContentManifest|null>}
   */
  async byHash(identity, hash) {
    return this.#read(await this.#provider.findOne(ContentManifests.STORE, keyOf(identity, hash)));
  }

  /**
   * Keeps a manifest. A record is inserted once per identity and hash; a
   * second arrival of the same manifest touches its receipt time and, when it
   * brings a node broadcast the record lacked, the body and its envelope, so a
   * manifest first pulled over HTTP becomes servable. A signer given here
   * resolves the record; one put with none is held under `expireAt`.
   *
   * @param {Omit<ContentManifestFields, 'applied'|'receivedAt'>} manifest
   * @param {{ now?: Date }} [options] the receipt time
   * @returns {Promise<{inserted: boolean}>}
   */
  async put(manifest, { now = new Date() } = {}) {
    const {
      identity, hash, version, ownedFrom, signer = null, data, envelope = null, expireAt = null,
    } = manifest;
    const record = new ContentManifest({
      identity, hash, version, ownedFrom, signer, data, envelope, applied: false, receivedAt: now, expireAt: signer === null ? expireAt : null,
    });
    const existing = await this.#provider.findOne(ContentManifests.STORE, keyOf(identity, hash));
    if (!existing) {
      await this.#provider.insert(ContentManifests.STORE, [ContentManifests.toStored(record)]);
      return { inserted: true };
    }
    /** @type {Record<string, unknown>} */
    const set = { receivedAt: now };
    /** @type {string[]} */
    const unset = [];
    if (record.isServable) {
      set.data = record.data;
      set.envelope = record.envelope;
    }
    if (record.isResolved) {
      set.signer = record.signer;
      unset.push('expireAt');
    }
    await this.#provider.update(ContentManifests.STORE, keyOf(identity, hash), { set, unset });
    return { inserted: false };
  }

  /**
   * Resolves a held record: the owner whose signature verifies over it, and the
   * expiry cleared.
   * @param {string} identity
   * @param {string} hash
   * @param {string} signer
   */
  async resolve(identity, hash, signer) {
    if (typeof signer !== 'string' || signer.length === 0) throw new Error(`ContentManifests ${hash}: a signer is a non-empty string`);
    await this.#provider.update(ContentManifests.STORE, keyOf(identity, hash), { set: { signer }, unset: ['expireAt'] });
  }

  /**
   * Removes one record.
   * @param {string} identity
   * @param {string} hash
   * @returns {Promise<boolean>} whether a record was removed
   */
  async remove(identity, hash) {
    return (await this.#provider.remove(ContentManifests.STORE, keyOf(identity, hash))) > 0;
  }

  /**
   * Removes every record of an app identity.
   * @param {string} identity
   * @returns {Promise<number>} how many were removed
   */
  async removeAll(identity) {
    if (typeof identity !== 'string' || identity.length === 0) throw new Error('ContentManifests: an identity is a non-empty string');
    return this.#provider.remove(ContentManifests.STORE, { identity });
  }

  /**
   * Marks the manifest whose content this node delivered to the app, and
   * clears the mark on the identity's other records. Never inserts: a node
   * cannot have applied a manifest it never stored.
   * @param {string} identity
   * @param {string} hash
   */
  async markApplied(identity, hash) {
    const key = keyOf(identity, hash);
    await this.#provider.update(ContentManifests.STORE, { identity, hash: { ne: hash }, applied: true }, { set: { applied: false } });
    await this.#provider.update(ContentManifests.STORE, key, { set: { applied: true } });
  }

  /**
   * Removes the records written before a manifest carried its hash; nothing
   * reads them.
   * @returns {Promise<number>} how many were removed
   */
  async dropHashless() {
    return this.#provider.remove(ContentManifests.STORE, { hash: { exists: false } });
  }

  /**
   * Every resolved record's identity, hash, rank and signer, and whether it
   * arrived in a broadcast the node can re-serve: what an app's standing
   * manifest is picked from for the index the node publishes.
   * @returns {Promise<Array<ManifestRank & {identity: string, hash: string, signer: string, servable: boolean}>>}
   */
  async resolved() {
    const stored = /** @type {Array<Pick<ContentManifestRecord, 'identity'|'hash'|'version'|'ownedFrom'|'envelope'> & {signer: string}>} */ (
      await this.#provider.find(ContentManifests.STORE, RESOLVED, {
        fields: ['identity', 'hash', 'version', 'ownedFrom', 'signer', 'envelope'],
      }));
    return stored.map((s) => ({
      identity: s.identity, hash: s.hash, version: s.version, ownedFrom: s.ownedFrom, signer: s.signer, servable: s.envelope != null,
    }));
  }

  /**
   * The rank of every record held, resolved or not: the sync round's local
   * view. A body held unresolved is already fetched.
   * @returns {Promise<Array<ManifestRank & {identity: string}>>}
   */
  async ranks() {
    const stored = /** @type {Array<ManifestRank & {identity: string}>} */ (
      await this.#provider.find(ContentManifests.STORE, {}, { fields: ['identity', 'version', 'ownedFrom'] }));
    return stored.map((s) => ({ identity: s.identity, version: s.version, ownedFrom: s.ownedFrom }));
  }

  /**
   * The re-servable broadcasts of the resolved records held for the identities
   * asked, each rebuilt as the node broadcast it arrived in.
   * @param {string[]} identities
   * @returns {Promise<ManifestBroadcast[]>}
   */
  async broadcasts(identities) {
    if (!Array.isArray(identities) || identities.length === 0) return [];
    const stored = /** @type {Array<{envelope: Record<string, unknown>, data: ManifestBody}>} */ (await this.#provider.find(
      ContentManifests.STORE,
      { identity: { in: identities }, ...RESOLVED, envelope: { exists: true } },
      { fields: ['envelope', 'data'] },
    ));
    return stored.map((s) => ({ ...s.envelope, data: s.data }));
  }

  /**
   * Each identity with a resolved record, once, with the app name its records
   * name.
   * @returns {Promise<Array<{identity: string, appName: string}>>}
   */
  async resolvedIdentities() {
    const stored = /** @type {Array<Pick<ContentManifestRecord, 'identity'|'data'>>} */ (
      await this.#provider.find(ContentManifests.STORE, RESOLVED, { fields: ['identity', 'data'] }));
    /** @type {Map<string, {identity: string, appName: string}>} */
    const byIdentity = new Map();
    for (const s of stored) {
      const appName = s.data?.appName;
      if (typeof appName === 'string' && appName && !byIdentity.has(s.identity)) byIdentity.set(s.identity, { identity: s.identity, appName });
    }
    return [...byIdentity.values()];
  }
}

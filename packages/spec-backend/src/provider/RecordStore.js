import { asError } from '@runonflux/flux-spec/internal';
import { readFields, readRecord } from './fieldChecks.js';

/** @import { StorageProvider } from './StorageProvider.js' */
/** @import { StorageQuery, FindOptions } from './types.js' */
/** @import { FieldChecks } from './fieldChecks.js' */

/**
 * A whole record as a store hands it out: R's fields, keyed by name.
 * @template {object} R
 * @typedef {Pick<R, keyof R & string>} Whole
 */

/**
 * One store's records read through a provider, each checked against the
 * store's field checks before it is handed out. A record that fails its
 * checks is passed to `onUnreadable` and left out.
 *
 * A whole record is handed out with every stored field: those R names checked,
 * the rest, such as a registered spec's own, for the domain class that reads
 * them. A record read with named fields is handed out as those fields alone.
 *
 * @template {object} R - the fields the store's records hold, as the store checks them
 */
export class RecordStore {
  /** @type {StorageProvider} */
  #provider;

  /** @type {string} */
  #store;

  /** @type {FieldChecks<R>} */
  #checks;

  /** @type {(stored: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {string} store
   * @param {FieldChecks<R>} checks
   * @param {(stored: object, error: Error) => void} onUnreadable - told of each record that fails its checks
   */
  constructor(provider, store, checks, onUnreadable) {
    this.#provider = provider;
    this.#store = store;
    this.#checks = checks;
    this.#onUnreadable = onUnreadable;
  }

  /**
   * Records matching a query.
   *
   * @overload
   * @param {StorageQuery} [query]
   * @param {Omit<FindOptions, 'fields'>} [options]
   * @returns {Promise<Array<Whole<R>>>}
   */
  /**
   * Records matching a query, each with only the fields named. `required`
   * names those of them the query guarantees a record holds; a record without
   * one is unreadable.
   *
   * @template {keyof R & string} K
   * @template {K} [Q=never]
   * @overload
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'fields'> & {fields: K[], required?: Q[]|undefined}} options
   * @returns {Promise<Array<Pick<R, K> & Required<Pick<R, Q>>>>}
   */
  /**
   * @template {keyof R & string} K
   * @template {K} [Q=never]
   * @param {StorageQuery} [query]
   * @param {Omit<FindOptions, 'fields'> & {fields?: K[], required?: Q[]|undefined}} [options]
   * @returns {Promise<Array<Whole<R>|(Pick<R, K> & Required<Pick<R, Q>>)>>}
   */
  async find(query, options = {}) {
    const { required = [], ...findOptions } = options;
    const stored = await this.#provider.find(this.#store, query, findOptions);
    const { fields } = findOptions;
    /** @type {Array<Whole<R>|(Pick<R, K> & Required<Pick<R, Q>>)>} */
    const read = [];
    for (const record of stored) {
      const checked = fields === undefined ? this.#whole(record) : this.#named(record, fields, required);
      if (checked !== null) read.push(checked);
    }
    return read;
  }

  /**
   * The first record matching a query, or null; null too when it fails its checks.
   *
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'limit'|'fields'>} [options]
   * @returns {Promise<Whole<R>|null>}
   */
  async findOne(query, options) {
    const stored = await this.#provider.findOne(this.#store, query, options);
    return stored === null ? null : this.#whole(stored);
  }

  /**
   * @param {object} stored
   * @returns {Whole<R>|null}
   */
  #whole(stored) {
    try {
      return { ...stored, ...readRecord(stored, this.#checks, this.#what) };
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  /**
   * @template {keyof R & string} K
   * @template {K} Q
   * @param {object} stored
   * @param {readonly K[]} fields
   * @param {readonly Q[]} required
   * @returns {(Pick<R, K> & Required<Pick<R, Q>>)|null}
   */
  #named(stored, fields, required) {
    try {
      return readFields(stored, this.#checks, fields, this.#what, required);
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  get #what() { return `${this.#store}: a record`; }
}

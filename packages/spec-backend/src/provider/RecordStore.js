/** @import { StorageProvider } from './StorageProvider.js' */
/** @import { StorageQuery, FindOptions } from './types.js' */

/**
 * One store's records read through a provider, typed as the collection that
 * writes the store writes them. A store is written only through its collection,
 * so a record read back has the shape that collection gave it; the trust lives
 * here, once, rather than at each read.
 *
 * @template {object} R - a record as the collection writes it
 */
export class RecordStore {
  /** @type {StorageProvider} */
  #provider;

  /** @type {string} */
  #store;

  /**
   * @param {StorageProvider} provider
   * @param {string} store
   */
  constructor(provider, store) {
    this.#provider = provider;
    this.#store = store;
  }

  /**
   * Records matching a query.
   *
   * @overload
   * @param {StorageQuery} [query]
   * @param {Omit<FindOptions, 'fields'>} [options]
   * @returns {Promise<R[]>}
   */
  /**
   * Records matching a query, each with only the fields named.
   *
   * @template {keyof R & string} K
   * @overload
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'fields'> & {fields: K[]}} options
   * @returns {Promise<Array<Pick<R, K>>>}
   */
  /**
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {Promise<object[]>}
   */
  find(query, options) {
    return this.#provider.find(this.#store, query, options);
  }

  /**
   * The first record matching a query, or null.
   *
   * @overload
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'limit'|'fields'>} [options]
   * @returns {Promise<R|null>}
   */
  /**
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'limit'>} [options]
   * @returns {Promise<object|null>}
   */
  findOne(query, options) {
    return this.#provider.findOne(this.#store, query, options);
  }
}

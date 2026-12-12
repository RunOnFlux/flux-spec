import { StorageProvider } from '../provider/StorageProvider.js';

/** @import { StorageIndex } from '../provider/types.js' */
/** @import { LimitCounterRecord } from './types.js' */

const TYPE = 'fluxlimitcounterrecord';

/** @param {unknown} value @returns {value is string} */
const isNamed = (value) => typeof value === 'string' && value.length > 0;
/** @param {unknown} value @returns {value is number} */
const isInstant = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * The limit-counter records nodes gossip: each start of a limited session,
 * under a purpose and the hash of what it counts (never the caller), so a
 * window's usage outlives the node counting it. One record per purpose, key
 * and session, however many copies arrive; each record holds its own end
 * (`endsAt`, a Date), and goes at it.
 */
export class LimitCounterRecords {
  /** @type {string} */
  static STORE = 'limitCounterRecords';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['purpose', 'key', 'sessionId'], unique: true },
    { fields: ['purpose', 'key', 'startedAt'] },
    // consensus: limit-record-expires
    { fields: ['endsAt'], expireAfterSeconds: 0 },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @param {StorageProvider} provider */
  constructor(provider) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('LimitCounterRecords requires a StorageProvider instance');
    }
    this.#provider = provider;
  }

  /** Creates the indexes the store's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(LimitCounterRecords.STORE, LimitCounterRecords.INDEXES);
  }

  /**
   * Records a start: added once per purpose, key and session, its other
   * fields set from every copy. Only the record's own fields are stored.
   *
   * @param {LimitCounterRecord} record
   * @returns {Promise<boolean>} whether it was added
   */
  async record(record) {
    const {
      type, version, purpose, key, sessionId, startedAt, endsAt,
    } = record ?? {};
    if (type !== TYPE || !Number.isSafeInteger(version) || !isNamed(purpose) || !isNamed(key) || !isNamed(sessionId)
      || !isInstant(startedAt) || !isInstant(endsAt)) {
      throw new Error('LimitCounterRecords: a record is a fluxlimitcounterrecord holding version, purpose, key, sessionId, startedAt and endsAt');
    }
    const added = await this.#provider.addOrSet(LimitCounterRecords.STORE, [{
      // consensus: limit-record-per-session
      query: { purpose, key, sessionId },
      add: { purpose, key, sessionId },
      set: {
        // consensus: limit-record-ends-as-date
        type, version, startedAt, endsAt: new Date(endsAt),
      },
    }]);
    return added === 1;
  }

  /**
   * How many sessions of a purpose and key started at or after an instant.
   *
   * @param {string} purpose
   * @param {string} key
   * @param {number} from - epoch ms
   * @returns {Promise<number>}
   */
  async windowUsage(purpose, key, from) {
    // consensus: limit-window-from-start
    return this.#provider.count(LimitCounterRecords.STORE, { purpose: String(purpose), key: String(key), startedAt: { gte: Number(from) } });
  }
}

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import { ADMISSION_SENDER_FIELDS } from './AppMessage.js';
import {
  required, optional, orNull, isString, isBoolean, isDate, isObject,
} from '../provider/fieldChecks.js';

/** @import { StorageIndex } from '../provider/types.js' */
/** @import { FieldChecks } from '../provider/types.js' */
/** @import { HeldMessage, HeldArrivalWrite } from './types.js' */

/** @param {unknown} value @returns {value is unknown[]} */
const isList = (value) => Array.isArray(value);

/** @type {FieldChecks<HeldMessage>} */
const CHECKS = Object.freeze({
  key: required(isString),
  message: required(isObject),
  heldAt: required(isDate),
  expireAt: required(isDate),
  admission: optional(isObject),
  envelope: required(orNull(isObject)),
  networkPath: required(orNull(isList)),
  from: required(orNull(isString)),
  authenticated: required(isBoolean),
});

const NO_ARRIVAL = Object.freeze({ envelope: null, networkPath: null, from: null });

/**
 * The app messages a node holds until it checks them: one row per message,
 * keyed on the whole message (`keyOf`), so a forged copy arriving first does
 * not stand in for the genuine one. A row is written by the first copy of its
 * message; a later copy over an authenticated link marks it authenticated, and
 * one that also carries its broadcast records that broadcast.
 */
export class HeldMessages {
  /** @type {string} */
  static STORE = 'heldMessages';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['key'], unique: true },
    { fields: ['heldAt'] },
    { fields: ['admission.clientTag'] },
    { fields: ['admission.originKey'] },
    // a row never checked goes at its expireAt
    { fields: ['expireAt'], expireAfterSeconds: 0 },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<HeldMessage>} */
  #records;

  /**
   * @param {StorageProvider} provider
   * @param {{onUnreadable?: ((stored: object, error: Error) => void)|undefined}} [options]
   *   `onUnreadable` is told of each stored row that fails its checks, which is left out
   */
  constructor(provider, options = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('HeldMessages requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, HeldMessages.STORE, CHECKS, options.onUnreadable ?? (() => {}));
  }

  /**
   * A message's row key: the SHA-256 of its JSON, hex.
   * @param {Record<string, unknown>} message
   * @returns {string}
   */
  static keyOf(message) {
    return bytesToHex(sha256(utf8ToBytes(JSON.stringify(message))));
  }

  /** Creates the indexes the store's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(HeldMessages.STORE, HeldMessages.INDEXES);
  }

  /**
   * Holds arrivals: each message's first copy adds its row; a later copy over
   * an authenticated link marks the row authenticated and records the
   * broadcast it carries.
   *
   * @param {readonly HeldArrivalWrite[]} arrivals
   * @returns {Promise<number>} how many rows were added
   */
  async hold(arrivals) {
    const writes = arrivals.map(({
      message, authenticated, arrival, admission, heldAt, expireAt,
    }) => {
      if (!isObject(message) || !isString(message.hash) || !(heldAt instanceof Date) || !(expireAt instanceof Date)) {
        throw new Error('HeldMessages: an arrival holds its message (with its hash), heldAt and expireAt');
      }
      const key = HeldMessages.keyOf(message);
      const fixed = {
        key, message, heldAt, expireAt, ...(admission ? { admission } : {}),
      };
      const carried = arrival ?? NO_ARRIVAL;
      if (!authenticated) return { query: { key }, add: { ...fixed, ...carried, authenticated: false } };
      return arrival
        ? { query: { key }, add: fixed, set: { ...carried, authenticated: true } }
        : { query: { key }, add: { ...fixed, ...carried }, set: { authenticated: true } };
    });
    return this.#provider.addOrSet(HeldMessages.STORE, writes);
  }

  /**
   * The rows held longest, oldest first.
   * @param {number} limit
   * @returns {Promise<HeldMessage[]>}
   */
  async oldest(limit) {
    return this.#records.find({}, { sort: { heldAt: 1 }, limit });
  }

  /**
   * When the row held longest was held, or null when none is.
   * @returns {Promise<?Date>}
   */
  async oldestHeldAt() {
    const [row] = await this.#records.find({}, {
      fields: ['heldAt'], required: ['heldAt'], sort: { heldAt: 1 }, limit: 1,
    });
    return row?.heldAt ?? null;
  }

  /**
   * How many rows are held.
   * @returns {Promise<number>}
   */
  async count() {
    return this.#provider.count(HeldMessages.STORE, {});
  }

  /**
   * Removes a message's row.
   * @param {string} key
   * @returns {Promise<number>} how many rows were removed
   */
  async remove(key) {
    return this.#provider.remove(HeldMessages.STORE, { key: String(key) });
  }

  /**
   * The hashes of the messages held under one sender's admission.
   * @param {{clientTag: string}|{originKey: string}} sender
   * @returns {Promise<string[]>}
   */
  async hashesAdmittedFor(sender) {
    const fields = Object.keys(sender ?? {});
    const field = ADMISSION_SENDER_FIELDS.find((known) => known === fields[0]);
    const value = field === undefined ? undefined : Reflect.get(sender, field);
    if (fields.length !== 1 || field === undefined || !isString(value)) {
      throw new Error('HeldMessages: a sender is named by its clientTag or its originKey');
    }
    return [...(await this.admittedFor(field, [value])).get(value)?.keys() ?? []];
  }

  /**
   * The messages held under each of many senders' admissions, in one read: each
   * sender's hashes with the instant each is held until, the latest where copies
   * of one hash are held.
   * @param {'clientTag'|'originKey'} field - what names a sender
   * @param {readonly string[]} senders
   * @returns {Promise<Map<string, Map<string, Date>>>} every sender asked for, an empty map for one with none
   */
  async admittedFor(field, senders) {
    if (!ADMISSION_SENDER_FIELDS.includes(field) || !senders.every(isString)) {
      throw new Error('HeldMessages: a sender is named by its clientTag or its originKey');
    }
    /** @type {Map<string, Map<string, Date>>} */
    const held = new Map(senders.map((sender) => [sender, new Map()]));
    if (held.size === 0) return held;
    const rows = await this.#records.find(
      { [`admission.${field}`]: { in: [...held.keys()] } },
      { fields: ['message', 'admission', 'expireAt'], required: ['message', 'expireAt'] },
    );
    for (const { message, admission, expireAt } of rows) {
      const hash = message['hash'];
      const hashes = held.get(String(admission?.[field]));
      if (!hashes || !isString(hash)) continue;
      const until = hashes.get(hash);
      if (until === undefined || until < expireAt) hashes.set(hash, expireAt);
    }
    return held;
  }
}

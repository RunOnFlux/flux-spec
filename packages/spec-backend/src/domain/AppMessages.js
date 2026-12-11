import { APP_EVENT_TYPE } from '@runonflux/flux-spec';
import {
  AppMessage, MESSAGE_CHECKS, PAYMENT_FIELDS, POOL_FIELDS, ADMISSION_SENDER_FIELDS, PAYMENT_REQUIRED, CONTENTS_REQUIRED,
} from './AppMessage.js';
import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import {
  required, optional, isBoolean, isString,
} from '../provider/fieldChecks.js';
import { asError } from '@runonflux/flux-spec/internal';

/**
 * The fields the collection stores beside each record so that every query it
 * answers is an indexed comparison. Computed on every write, taken off on
 * every read.
 *
 *   nameKey  the name the contents carry, in lower case
 *   paid     whether the record holds a payment
 *   held     whether the record holds contents
 */
export const MESSAGE_DERIVED_FIELDS = Object.freeze(/** @type {const} */ (['nameKey', 'paid', 'held']));

/** @import { AppMessagePayment } from './types.js' */
/** @import { AppMessageContents } from './types.js' */
/** @import { AppMessagePool } from './types.js' */
/** @import { StoredAppMessage } from './types.js' */
/** @import { ScannedPayment } from './types.js' */
/** @import { CarriedPayment } from './types.js' */
/** @import { SignedContents } from './types.js' */
/** @import { WholeMessage } from './types.js' */
/** @import { RecordedPayments } from './types.js' */
/** @import { StoredContents } from './types.js' */
/** @import { PaymentPosition } from './types.js' */
/** @import { UnplacedPayment } from './types.js' */
/** @import { ReplacedPayment } from './types.js' */
/** @import { AppFilter } from './types.js' */
/** @import { StorageIndex, StorageQuery } from '../provider/types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/** @type {FieldChecks<StoredAppMessage>} */
const STORED_CHECKS = Object.freeze({
  ...MESSAGE_CHECKS,
  paid: required(isBoolean),
  held: required(isBoolean),
  nameKey: optional(isString),
});

const PAID = { paid: true, notOnChain: { ne: true } };
const CONFIRMED = { ...PAID, held: true };
const POOLED = { held: true, paid: false };

/** The fields every confirmed record holds: a payment's and its contents'. */
const CONFIRMED_REQUIRED = Object.freeze([...PAYMENT_REQUIRED, ...CONTENTS_REQUIRED]);

/** @typedef {keyof StoredAppMessage & string} StoredField */
/** @typedef {typeof PAYMENT_FIELDS[number]} PaymentField */
/** @typedef {typeof PAYMENT_REQUIRED[number]} PaidField */
/** @typedef {PaidField|typeof CONTENTS_REQUIRED[number]} ConfirmedField */

/**
 * A confirmed record read as named fields: each one a confirmed record holds is present.
 * @template {StoredField} K
 * @typedef {Pick<StoredAppMessage, K> & Required<Pick<StoredAppMessage, K & ConfirmedField>>} ConfirmedFields
 */

/**
 * A payment read as named fields: each one every payment holds is present.
 * @template {PaymentField} K
 * @typedef {Omit<Pick<StoredAppMessage, 'hash'|K> & Required<Pick<StoredAppMessage, K & PaidField>>, 'hash'>} PaymentFields
 */

/**
 * The fields read that a whole read requires of every record the query matches:
 * a record without one is unreadable, as it is to a whole read.
 * @template {string} K
 * @template {string} D
 * @param {readonly K[]} fields
 * @param {readonly D[]} demanded
 * @returns {Array<K & D>}
 */
function requiredAmong(fields, demanded) {
  /** @type {ReadonlySet<string>} */
  const among = new Set(demanded);
  return fields.filter(/** @returns {field is K & D} */ (field) => among.has(field));
}

/** @param {unknown} name @returns {string} */
function nameKeyOf(name) {
  return String(name).toLowerCase();
}

/** @param {unknown} hash @returns {asserts hash is string} */
function assertHash(hash) {
  if (typeof hash !== 'string' || hash.length === 0) throw new Error('AppMessages: a hash is a non-empty string');
}

/**
 * @param {Omit<ScannedPayment, 'hash'>} payment
 * @returns {AppMessagePayment}
 */
function paymentFields(payment) {
  return {
    txid: payment.txid,
    height: payment.height,
    ...(payment.txIndex === undefined ? {} : { txIndex: payment.txIndex }),
    value: payment.value,
    blockTime: payment.blockTime ?? null,
    syncAttempts: 0,
    nextRetryHeight: payment.height,
    ...(payment.voided === true ? { voided: true } : {}),
  };
}

// The state a payment carries beyond the chain's facts: what the sync marks
// set (markSyncAttempt, markNotFound, markNotOnChain).
/**
 * @param {CarriedPayment} payment
 * @returns {Partial<AppMessagePayment>}
 */
function carriedState(payment) {
  const sync = Number.isInteger(payment.syncAttempts) && Number.isInteger(payment.nextRetryHeight);
  return {
    ...(sync ? { syncAttempts: payment.syncAttempts, nextRetryHeight: payment.nextRetryHeight } : {}),
    ...(Number.isInteger(payment.retryFromHeight) ? { retryFromHeight: payment.retryFromHeight } : {}),
    ...(payment.messageNotFound === true ? { messageNotFound: true } : {}),
    ...(payment.notOnChain === true ? { notOnChain: true } : {}),
  };
}

/** @param {ScannedPayment} payment */
function assertPayment(payment) {
  assertHash(payment?.hash);
  if (typeof payment.txid !== 'string' || payment.txid.length === 0) throw new Error(`AppMessages ${payment.hash}: a payment names its transaction`);
  if (!Number.isInteger(payment.height) || payment.height < 0) throw new Error(`AppMessages ${payment.hash}: a payment has an integer height`);
  if (!Number.isFinite(payment.value) || payment.value < 0) throw new Error(`AppMessages ${payment.hash}: a payment has a value`);
}

/**
 * The app messages: one AppMessage per hash, stored through a StorageProvider.
 * The chain scan writes the payment half; a route that verified a signed event
 * writes the contents half; the temporary pool, the paid hashes awaiting
 * contents and the confirmed messages are the records in each state.
 */
export class AppMessages {
  /** @type {string} */
  static STORE = 'appMessages';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['hash'], unique: true },
    { fields: ['nameKey'] },
    { fields: ['height'] },
    // a record without a position is indexed under null, so withoutPosition reads
    // only those
    { fields: ['txIndex'] },
    { fields: ['paid', 'held'] },
    { fields: ['nextRetryHeight'] },
    { fields: ['contentManifest.identity'] },
    { fields: ['payableUntil'] },
    { fields: ['clientTag'] },
    { fields: ['originKey'] },
    { fields: ['appSpecifications.version'] },
    // only a payment a reorganisation replaced carries it
    { fields: ['replaced'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<StoredAppMessage>} */
  #records;
  /** @type {(stored: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{ onUnreadable?: ((stored: object, error: Error) => void)|undefined }} [options]
   *   told of each stored record that cannot be read; the record is left out
   */
  constructor(provider, { onUnreadable = () => {} } = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('AppMessages requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, AppMessages.STORE, STORED_CHECKS, onUnreadable);
    this.#onUnreadable = onUnreadable;
  }

  /**
   * The record as the collection stores it: its own stored form and the
   * derived fields.
   * @param {AppMessage} record
   * @returns {StoredAppMessage}
   */
  static toStored(record) {
    const { name } = record;
    return {
      ...record.serialize(),
      paid: record.payment !== null,
      held: record.contents !== null,
      ...(name === null || name === undefined ? {} : { nameKey: nameKeyOf(name) }),
    };
  }

  /**
   * The record a stored form holds.
   * @param {object} stored
   * @returns {AppMessage}
   */
  static fromStored(stored) {
    /** @type {Record<string, unknown>} */
    const doc = { ...stored };
    for (const field of MESSAGE_DERIVED_FIELDS) delete doc[field];
    return AppMessage.deserialize(doc);
  }

  /**
   * @param {?object} stored
   * @returns {?AppMessage}
   */
  #read(stored) {
    if (!stored) return null;
    try {
      return AppMessages.fromStored(stored);
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  /**
   * @param {Record<string, unknown>} query
   * @param {Omit<import('../provider/types.js').FindOptions, 'limit'|'fields'>} [options]
   * @returns {Promise<?AppMessage>}
   */
  async #findOne(query, options) {
    return this.#read(await this.#records.findOne(query, options));
  }

  /**
   * @param {Record<string, unknown>} query
   * @param {Omit<import('../provider/types.js').FindOptions, 'fields'>} [options]
   * @returns {Promise<AppMessage[]>}
   */
  async #find(query, options) {
    const stored = await this.#records.find(query, options);
    return stored.map((s) => this.#read(s)).filter((record) => record !== null);
  }

  /** Creates the indexes the collection's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(AppMessages.STORE, AppMessages.INDEXES);
  }

  // ── any state ──────────────────────────────────────────────────────

  /**
   * @param {string} hash
   * @returns {Promise<AppMessage|null>}
   */
  async byHash(hash) {
    assertHash(hash);
    return this.#findOne({ hash });
  }

  /**
   * @param {string[]} hashes
   * @returns {Promise<AppMessage[]>}
   */
  async byHashes(hashes) {
    if (hashes.length === 0) return [];
    return this.#find({ hash: { in: hashes } });
  }

  // ── the payment half ───────────────────────────────────────────────

  /**
   * The payment the chain holds for a hash, or null: a record whose
   * transaction the chain does not hold is no payment.
   * @param {string} hash
   * @returns {Promise<?AppMessagePayment>}
   */
  async payment(hash) {
    assertHash(hash);
    const record = await this.#findOne({ hash, ...PAID });
    return record ? record.payment : null;
  }

  /**
   * The payments the chain holds for hashes, by hash.
   * @overload
   * @param {string[]} hashes
   * @returns {Promise<Map<string, AppMessagePayment>>}
   */
  /**
   * The payments the chain holds for hashes, by hash, each as the named
   * payment fields alone, its record checked on those fields.
   * @template {PaymentField} K
   * @overload
   * @param {string[]} hashes
   * @param {{fields: K[]}} options
   * @returns {Promise<Map<string, PaymentFields<K>>>}
   */
  /**
   * @template {PaymentField} K
   * @param {string[]} hashes
   * @param {{fields?: K[]}} [options]
   * @returns {Promise<Map<string, AppMessagePayment>|Map<string, PaymentFields<K>>>}
   */
  async payments(hashes, { fields } = {}) {
    if (hashes.length === 0) return new Map();
    if (fields) {
      const stored = await this.#records.find(
        { hash: { in: hashes }, ...PAID },
        // consensus: payment-fields-required
        { fields: ['hash', ...fields], required: requiredAmong(fields, PAYMENT_REQUIRED) },
      );
      /** @type {Map<string, PaymentFields<K>>} */
      const named = new Map();
      for (const { hash, ...payment } of stored) named.set(hash, payment);
      return named;
    }
    const records = await this.#find({ hash: { in: hashes }, ...PAID });
    /** @type {Map<string, AppMessagePayment>} */
    const byHash = new Map();
    for (const { hash, payment } of records) if (payment !== null) byHash.set(hash, payment);
    return byHash;
  }

  /**
   * Records a hash's payment as the chain scan found it. A hash's payment is
   * its first in chain order: a hash already paid keeps the payment it has,
   * and a payment the chain does not hold, or one a reorganisation replaced,
   * gives way to the chain's. Contents the node already holds for the hash make the record
   * confirmed.
   * @param {ScannedPayment} payment
   * @returns {Promise<'recorded'|'standing'>} whether this payment was
   *   recorded, or an earlier one stands
   */
  async recordPayment(payment) {
    const { standing } = await this.recordPayments([payment]);
    return standing.length ? 'standing' : 'recorded';
  }

  /**
   * Records payments as the chain scan or the bootstrap found them, each by
   * recordPayment's rule. Payments of one hash are its first in the order
   * given.
   * @param {ScannedPayment[]} payments
   * @returns {Promise<RecordedPayments>}
   *   the hashes whose payment was recorded, those whose earlier payment
   *   stands, and those of the recorded whose payment replaced one the chain
   *   does not hold or a reorganisation replaced
   */
  async recordPayments(payments) {
    /** @type {RecordedPayments} */
    const result = { recorded: [], standing: [], replaced: [] };
    if (payments.length === 0) return result;
    /** @type {Map<string, ScannedPayment>} */
    const byHash = new Map();
    for (const payment of payments) {
      assertPayment(payment);
      if (byHash.has(payment.hash)) result.standing.push(payment.hash);
      else byHash.set(payment.hash, payment);
    }
    const existing = (
      await this.#records.find({ hash: { in: [...byHash.keys()] } }, { fields: ['hash', 'txid', 'notOnChain', 'replaced'] }));
    // A payment the chain does not hold has no place in chain order, so it is
    // no payment here, as everywhere PAID is asked. A payment a reorganisation
    // replaced takes the position the chain now gives it.
    /** @param {Pick<StoredAppMessage, 'notOnChain'|'replaced'>} s */
    const unplaced = (s) => s.notOnChain === true || s.replaced !== undefined;
    const paid = new Set(existing.filter((s) => typeof s.txid === 'string' && !unplaced(s)).map((s) => s.hash));
    const stored = new Set(existing.map((s) => s.hash));
    const offChain = new Set(existing.filter(unplaced).map((s) => s.hash));
    /** @type {Record<string, unknown>[]} */
    const inserts = [];
    for (const [hash, payment] of byHash) {
      if (paid.has(hash)) {
        result.standing.push(hash);
        continue;
      }
      const fields = paymentFields(payment);
      if (stored.has(hash)) {
        // Held contents are kept; a payment the chain does not hold leaves
        // nothing of itself behind.
        const unset = [...PAYMENT_FIELDS.filter((field) => !(field in fields)), ...POOL_FIELDS];
        // eslint-disable-next-line no-await-in-loop
        await this.#provider.update(AppMessages.STORE, { hash }, { set: { ...fields, paid: true }, unset });
      } else {
        inserts.push({
          hash, ...fields, paid: true, held: false,
        });
      }
      result.recorded.push(hash);
      if (offChain.has(hash)) result.replaced.push(hash);
    }
    if (inserts.length) await this.#provider.insert(AppMessages.STORE, inserts);
    return result;
  }

  /**
   * Fills in the confirming block's time on a payment recorded without it.
   * @param {string} hash
   * @param {number} blockTime
   */
  async setBlockTime(hash, blockTime) {
    assertHash(hash);
    if (!Number.isFinite(blockTime) || blockTime <= 0) throw new Error(`AppMessages ${hash}: a block time is a positive number`);
    await this.#provider.update(AppMessages.STORE, { hash, paid: true }, { set: { blockTime } });
  }

  /**
   * Gives every payment awaiting contents another attempt from a height: one
   * recorded without an origin starts afresh from it, one with an origin keeps
   * its attempts and is asked for again at the height.
   * @param {number} height
   * @returns {Promise<number>} how many payments were reset
   */
  async resetSyncState(height) {
    const query = { ...PAID, held: false };
    const stored = (
      await this.#records.find(query, { fields: ['hash', 'retryFromHeight'] }));
    const fresh = stored.filter((s) => s.retryFromHeight === undefined || s.retryFromHeight === null).map((s) => s.hash);
    const retried = stored.filter((s) => !fresh.includes(s.hash)).map((s) => s.hash);
    if (fresh.length) {
      await this.#provider.update(AppMessages.STORE, { hash: { in: fresh } }, {
        set: {
          syncAttempts: 0, nextRetryHeight: height, retryFromHeight: height, messageNotFound: false,
        },
      });
    }
    if (retried.length) {
      await this.#provider.update(AppMessages.STORE, { hash: { in: retried } }, { set: { nextRetryHeight: height, messageNotFound: false } });
    }
    return stored.length;
  }

  /**
   * Every record holding a payment, whether or not the chain still holds its
   * transaction: the hash index as a whole.
   * @returns {Promise<AppMessage[]>}
   */
  async paid() {
    return this.#find({ paid: true });
  }

  /**
   * The payment counts, answered by the index without reading a record.
   * @returns {Promise<{paid: number, missing: number, notFound: number}>} the
   *   records holding a payment, those without the message, and those of them
   *   this node has stopped looking for
   */
  async paymentCounts() {
    const [paid, missing, notFound] = await Promise.all([
      this.#provider.count(AppMessages.STORE, { paid: true }),
      this.#provider.count(AppMessages.STORE, { paid: true, held: false }),
      this.#provider.count(AppMessages.STORE, { paid: true, held: false, messageNotFound: true }),
    ]);
    return { paid, missing, notFound };
  }

  /**
   * The payments recorded without their position in the block. A payment marked
   * not on the chain is decided and not among them.
   * @returns {Promise<UnplacedPayment[]>}
   */
  async withoutPosition() {
    const stored = await this.#records.find(
      { ...PAID, txIndex: { exists: false } },
      { fields: ['hash', 'txid', 'height'], required: ['txid', 'height'] },
    );
    return stored.map(({ hash, txid, height }) => ({ hash, txid, height }));
  }

  /**
   * Records a payment's position in its block, and the height the chain holds
   * it at.
   * @param {string} hash
   * @param {PaymentPosition} position
   */
  async setPosition(hash, { txIndex, height }) {
    assertHash(hash);
    if (!Number.isInteger(txIndex) || txIndex < 0 || !Number.isInteger(height) || height < 0) {
      throw new Error(`AppMessages ${hash}: a position is an integer index at an integer height`);
    }
    await this.#provider.update(AppMessages.STORE, { hash, paid: true }, { set: { txIndex, height } });
  }

  /**
   * Records many payments' positions in one write. Every position is checked
   * before any is written.
   * @param {Array<PaymentPosition & {hash: string}>} positions
   */
  async setPositions(positions) {
    for (const { hash, txIndex, height } of positions) {
      assertHash(hash);
      if (!Number.isInteger(txIndex) || txIndex < 0 || !Number.isInteger(height) || height < 0) {
        throw new Error(`AppMessages ${hash}: a position is an integer index at an integer height`);
      }
    }
    if (positions.length === 0) return;
    await this.#provider.updateEach(AppMessages.STORE, positions.map(({ hash, txIndex, height }) => ({
      query: { hash, paid: true }, change: { set: { txIndex, height } },
    })));
  }

  /**
   * The payments whose contents this node does not hold and should ask for:
   * paid, not voided, past their retry height unless forced, and not marked
   * not found unless forced. Earliest first.
   * @param {{height: number, force?: boolean|undefined}} options
   * @returns {Promise<Array<AppMessagePayment & {hash: string}>>} payment halves, each with its hash
   */
  async awaitingContents({ height, force = false }) {
    /** @type {StorageQuery & {messageNotFound?: StorageQuery, or?: StorageQuery[]}} */
    const query = { ...PAID, held: false, voided: { ne: true } };
    if (!force) {
      query.messageNotFound = { ne: true };
      query.or = [{ nextRetryHeight: { exists: false } }, { nextRetryHeight: { lte: height } }];
    }
    const records = await this.#find(query, { sort: { height: 1 } });
    return records.flatMap(({ hash, payment }) => (payment === null ? [] : [{ hash, ...payment }]));
  }

  /**
   * Records a failed attempt to fetch a hash's contents and the height the
   * next attempt waits for. A payment is recorded with no retryFromHeight: the
   * height this node first looked for its contents is set here, by the caller,
   * and the looking is counted from it.
   * @param {string} hash
   * @param {{syncAttempts: number, nextRetryHeight: number, retryFromHeight?: number|undefined}} attempt
   */
  async markSyncAttempt(hash, { syncAttempts, nextRetryHeight, retryFromHeight }) {
    assertHash(hash);
    const set = { syncAttempts, nextRetryHeight, ...(Number.isInteger(retryFromHeight) ? { retryFromHeight } : {}) };
    await this.#provider.update(AppMessages.STORE, { hash, paid: true }, { set });
  }

  /**
   * The payments whose contents this node does not hold and whose looking was
   * counted from their payment rather than from a look - retryFromHeight at
   * the payment's own height - are looked for again as if never looked for: no
   * attempts, not marked not found, asked for at the next look and counted
   * from it. A restarted payment has no retryFromHeight, so a second call
   * restarts none of them.
   * @returns {Promise<number>} how many payments were restarted
   */
  async restartLooking() {
    const stored = (
      await this.#records.find({ ...PAID, held: false, retryFromHeight: { exists: true } }, { fields: ['hash', 'height', 'retryFromHeight'] }));
    const fromPayment = stored.filter((s) => s.retryFromHeight === s.height).map((s) => s.hash);
    if (fromPayment.length === 0) return 0;
    return this.#provider.update(AppMessages.STORE, { hash: { in: fromPayment } }, {
      set: { syncAttempts: 0, messageNotFound: false },
      unset: ['nextRetryHeight', 'retryFromHeight'],
    });
  }

  /**
   * Marks a paid hash whose contents no peer could supply.
   * @param {string} hash
   */
  async markNotFound(hash) {
    assertHash(hash);
    await this.#provider.update(AppMessages.STORE, { hash, paid: true }, { set: { messageNotFound: true } });
  }

  /**
   * Marks a payment whose transaction the chain does not hold.
   * @param {string} hash
   */
  async markNotOnChain(hash) {
    assertHash(hash);
    await this.#provider.update(AppMessages.STORE, { hash, paid: true }, { set: { notOnChain: true }, unset: ['replaced'] });
  }

  /**
   * Marks many payments whose transactions the chain does not hold, in one write.
   * @param {string[]} hashes
   */
  async markAllNotOnChain(hashes) {
    hashes.forEach(assertHash);
    if (hashes.length === 0) return;
    await this.#provider.update(AppMessages.STORE, { hash: { in: hashes }, paid: true }, { set: { notOnChain: true }, unset: ['replaced'] });
  }

  /**
   * Marks the payments above a height replaced, as a reorganisation's rewind
   * does: each stays a payment, at the position it had, until a block pays its
   * hash again (recordPayments places it there) or its transaction will not be
   * mined (markAllNotOnChain). A payment already replaced keeps the tip it was
   * replaced at.
   * @param {number} height the fork
   * @param {number} tip the height of the tip the reorganisation replaced
   * @returns {Promise<number>} how many were marked
   */
  async replacePaymentsAbove(height, tip) {
    if (!Number.isInteger(height) || !Number.isInteger(tip)) throw new Error('AppMessages: a rewind names its fork and its tip as heights');
    return this.#provider.update(AppMessages.STORE, { ...PAID, height: { gt: height }, replaced: { exists: false } }, { set: { replaced: tip } });
  }

  /**
   * The replaced payments the chain has moved past: replaced at a tip below
   * this height, and not paid again since.
   * @param {number} height the block just scanned
   * @returns {Promise<ReplacedPayment[]>}
   */
  async replacedPayments(height) {
    const records = await this.#records.find({ ...PAID, replaced: { lt: height } }, { fields: ['hash', 'txid'], required: ['txid'] });
    return records.map(({ hash, txid }) => ({ hash, txid }));
  }

  /**
   * Marks a payment a void reaches: its contents are refused and not asked for.
   * @param {string} hash
   */
  async markVoided(hash) {
    assertHash(hash);
    await this.#provider.update(AppMessages.STORE, { hash, paid: true }, { set: { voided: true } });
  }

  /**
   * Unmarks payments a dropped void had reached.
   * @param {string[]} hashes
   */
  async unmarkVoided(hashes) {
    if (hashes.length === 0) return;
    await this.#provider.update(AppMessages.STORE, { hash: { in: hashes }, paid: true }, { unset: ['voided'] });
  }

  /**
   * Takes the payment off every record paid above a height, as a rewind does.
   * A record that then holds nothing is removed; held contents stay, as the
   * pool's.
   * @param {number} height
   * @returns {Promise<{kept: number, removed: number}>}
   */
  async removePaymentsAbove(height) {
    return this.#unpay({ paid: true, height: { gt: height } });
  }

  /**
   * Takes every payment off, as a reindex does; the rescan records them again.
   * @returns {Promise<{kept: number, removed: number}>}
   */
  async clearPayments() {
    return this.#unpay({ paid: true });
  }

  // Two writes and no read: a bare payment goes, and a record holding contents
  // keeps them as the pool's.
  /**
   * @param {Record<string, unknown>} query
   * @returns {Promise<{kept: number, removed: number}>}
   */
  async #unpay(query) {
    const removed = await this.#provider.remove(AppMessages.STORE, { ...query, held: false });
    const kept = await this.#provider.update(AppMessages.STORE, { ...query, held: true }, { set: { paid: false }, unset: [...PAYMENT_FIELDS] });
    return { kept, removed };
  }

  // ── the contents half ──────────────────────────────────────────────

  /**
   * Stores a verified event's contents against its hash: on a paid record the
   * record becomes confirmed; on no record the contents wait in the pool with
   * the pool's facts. Contents already held stay as they are.
   * @param {SignedContents} contents the message as signed, with its hash
   * @param {AppMessagePool} [pool] the pool's facts (POOL_FIELDS),
   *   kept only while the hash is unpaid
   * @returns {Promise<{record: AppMessage, stored: boolean}>}
   */
  async storeContents(contents, pool = {}) {
    assertHash(contents?.hash);
    if (typeof contents.signature !== 'string') throw new Error(`AppMessages ${contents.hash}: contents carry a signature`);
    const record = new AppMessage({ hash: contents.hash, contents });
    const held = record.contents;
    const existing = (await this.#records.findOne({ hash: contents.hash }));
    if (existing && typeof existing.signature === 'string') {
      return { record: AppMessages.fromStored(existing), stored: false };
    }
    const nameKey = record.name === null ? {} : { nameKey: nameKeyOf(record.name) };
    if (existing) {
      await this.#provider.update(AppMessages.STORE, { hash: contents.hash }, { set: { ...held, held: true, ...nameKey } });
    } else {
      const poolFacts = Object.fromEntries(POOL_FIELDS.filter((field) => pool[field] !== undefined).map((field) => [field, pool[field]]));
      await this.#provider.insert(AppMessages.STORE, [{
        hash: contents.hash, ...held, ...poolFacts, paid: false, held: true, ...nameKey,
      }]);
    }
    const stored = await this.byHash(contents.hash);
    if (stored === null) throw new Error(`AppMessages: the contents of ${contents.hash} are stored and not read back`);
    return { record: stored, stored: true };
  }

  /**
   * Holds the contents of many messages, each as storeContents holds it with no
   * pool facts, in one read and at most two writes: a record already holding
   * contents keeps them, a paid record takes its contents, and a hash with no
   * record becomes one held in the pool. A hash named twice is held once, by
   * its first contents.
   * @param {SignedContents[]} list the messages as signed, each with its hash
   * @returns {Promise<StoredContents>} the hashes
   *   whose contents this call holds, and those whose record already held some
   */
  async storeContentsMany(list) {
    /** @type {Map<string, AppMessage>} */
    const records = new Map();
    for (const contents of list) {
      assertHash(contents?.hash);
      if (typeof contents.signature !== 'string') throw new Error(`AppMessages ${contents.hash}: contents carry a signature`);
      if (!records.has(contents.hash)) records.set(contents.hash, new AppMessage({ hash: contents.hash, contents }));
    }
    /** @type {StoredContents} */
    const result = { stored: [], alreadyStored: [] };
    if (records.size === 0) return result;
    const existing = new Map(((await this.#records.find(
      { hash: { in: [...records.keys()] } },
      { fields: ['hash', 'signature'] },
    ))).map((stored) => [stored.hash, stored]));
    /** @type {Array<{query: Record<string, unknown>, change: {set: Record<string, unknown>}}>} */
    const changes = [];
    /** @type {Record<string, unknown>[]} */
    const inserts = [];
    for (const [hash, record] of records) {
      const prior = existing.get(hash);
      if (prior && typeof prior.signature === 'string') {
        result.alreadyStored.push(hash);
        continue;
      }
      const nameKey = record.name === null ? {} : { nameKey: nameKeyOf(record.name) };
      if (prior) {
        changes.push({ query: { hash, signature: { exists: false } }, change: { set: { ...record.contents, held: true, ...nameKey } } });
      } else {
        inserts.push({
          hash, ...record.contents, paid: false, held: true, ...nameKey,
        });
      }
      result.stored.push(hash);
    }
    if (changes.length) await this.#provider.updateEach(AppMessages.STORE, changes);
    if (inserts.length) await this.#provider.insert(AppMessages.STORE, inserts);
    return result;
  }

  // ── filling an empty store ─────────────────────────────────────────

  /**
   * Whether the store holds no record.
   * @returns {Promise<boolean>}
   */
  async isEmpty() {
    return (await this.#provider.count(AppMessages.STORE, {})) === 0;
  }

  /**
   * Adds whole records in one write, each hash's payment, contents or both, as
   * recordPayments, the sync marks and storeContents would leave them. For
   * filling a store that holds none of the hashes: nothing is read first, so a
   * hash the store already holds is recorded twice, and a hash named twice is
   * refused.
   * @param {WholeMessage[]} entries
   *   payment as recordPayment takes it, and the state a payment carries: the
   *   sync attempts with the height of the next (both or neither), and whether
   *   no peer supplied the contents (messageNotFound) or the chain does not
   *   hold the transaction (notOnChain); contents as storeContents takes them
   * @returns {Promise<void>}
   */
  async insertWhole(entries) {
    /** @type {Set<string>} */
    const named = new Set();
    const records = entries.map(({ hash, payment = null, contents = null }) => {
      assertHash(hash);
      if (named.has(hash)) throw new Error(`AppMessages ${hash}: named twice`);
      named.add(hash);
      if (payment === null && contents === null) throw new Error(`AppMessages ${hash}: a record holds a payment or contents`);
      /** @type {Record<string, unknown> & {hash: string, paid?: boolean, held?: boolean}} */
      const record = { hash };
      if (payment === null) {
        record.paid = false;
      } else {
        assertPayment({ ...payment, hash });
        Object.assign(record, paymentFields(payment), carriedState(payment), { paid: true });
      }
      if (contents === null) {
        record.held = false;
      } else {
        if (typeof contents.signature !== 'string') throw new Error(`AppMessages ${hash}: contents carry a signature`);
        if (contents.hash !== hash) throw new Error(`AppMessages ${hash}: the contents name ${contents.hash}`);
        const message = new AppMessage({ hash, contents });
        Object.assign(record, message.contents, { held: true }, message.name === null ? {} : { nameKey: nameKeyOf(message.name) });
      }
      return record;
    });
    if (records.length) await this.#provider.insert(AppMessages.STORE, records);
  }

  /**
   * The latest contents the pool holds under a name, in any letter case.
   * @param {string} name
   * @returns {Promise<AppMessage|null>}
   */
  async signedByName(name) {
    return this.#findOne({ ...POOLED, nameKey: nameKeyOf(name) }, { sort: { timestamp: -1 } });
  }

  /**
   * The transfer of an app waiting for payment, if the pool holds one: an
   * update of the name, in any letter case, naming an owner other than the
   * listed one, whose payment window the chain has not closed.
   * @param {string} name
   * @param {string} listedOwner - the owner the app's row lists
   * @returns {Promise<AppMessage|null>}
   */
  async waitingTransfer(name, listedOwner) {
    return this.#findOne({
      ...POOLED,
      nameKey: nameKeyOf(name),
      type: APP_EVENT_TYPE.UPDATE,
      'appSpecifications.owner': { ne: listedOwner },
      windowClosedAt: { exists: false },
    });
  }

  /**
   * Every record the pool holds: contents the chain has not paid, in arrival
   * order; with `receivedAfter`, only those that arrived after the stamp.
   * @param {{receivedAfter?: Date|null|undefined}} [options]
   * @returns {Promise<AppMessage[]>}
   */
  async pool({ receivedAfter = null } = {}) {
    const query = receivedAfter ? { ...POOLED, receivedAt: { gt: receivedAfter } } : POOLED;
    return this.#find(query, { sort: { receivedAt: 1 } });
  }

  /**
   * The hashes the pool holds under one sender of an admission: a client tag or
   * an admitting node's key.
   * @param {{clientTag: string}|{originKey: string}} sender - exactly one field
   * @returns {Promise<string[]>}
   */
  async pooledHashesBy(sender) {
    const fields = Object.keys(sender ?? {});
    const [field] = fields;
    const value = field === undefined || sender == null ? undefined : Reflect.get(sender, field);
    if (fields.length !== 1 || field === undefined || !ADMISSION_SENDER_FIELDS.some((known) => known === field)
      || typeof value !== 'string' || value.length === 0) {
      throw new Error(`AppMessages: a sender is one of ${ADMISSION_SENDER_FIELDS.join(', ')}`);
    }
    const stored = await this.#records.find({ ...POOLED, [field]: value }, { fields: ['hash'] });
    return stored.map((s) => s.hash);
  }

  /**
   * Reopens the payment windows a rewind moved below: pool records marked
   * closed at or above the height are unmarked.
   * @param {number} height
   */
  async reopenWindows(height) {
    await this.#provider.update(AppMessages.STORE, { ...POOLED, windowClosedAt: { gte: height } }, { unset: ['windowClosedAt'] });
  }

  /**
   * Marks the pool records whose payment window a block's stamp has passed,
   * once, with the block's height.
   * @param {{before: Date, height: number}} block the block's stamp and height
   */
  async closeWindows({ before, height }) {
    await this.#provider.update(
      AppMessages.STORE,
      { ...POOLED, windowClosedAt: { exists: false }, payableUntil: { lt: before } },
      { set: { windowClosedAt: height } },
    );
  }

  /**
   * The pool records whose payment window was seen closed at or before a height.
   * @param {number} height
   * @returns {Promise<AppMessage[]>}
   */
  async windowsClosedBy(height) {
    return this.#find({ ...POOLED, windowClosedAt: { lte: height } });
  }

  /**
   * Removes pool records: contents the chain did not pay in time.
   * @param {string[]} hashes
   */
  async dropUnpaid(hashes) {
    if (hashes.length === 0) return;
    await this.#provider.remove(AppMessages.STORE, { hash: { in: hashes }, ...POOLED });
  }

  /**
   * The ranks of the content manifests pool records carry for an identity.
   * @param {string} identity
   * @returns {Promise<import('./types.js').ManifestRank[]>}
   */
  async carriedManifestRanks(identity) {
    const records = await this.#find({ ...POOLED, 'contentManifest.identity': identity });
    return records
      .map((record) => record.contents?.contentManifest)
      .filter((manifest) => manifest !== null && typeof manifest === 'object')
      .map(({ version, ownedFrom }) => ({ version, ownedFrom }));
  }

  // ── confirmed messages ─────────────────────────────────────────────

  /**
   * Every confirmed message: paid and held.
   * @overload
   * @returns {Promise<AppMessage[]>}
   */
  /**
   * Every confirmed message as the named fields alone, its record checked on those fields.
   * @template {StoredField} K
   * @overload
   * @param {{fields: K[]}} options
   * @returns {Promise<Array<ConfirmedFields<K>>>}
   */
  /**
   * @template {StoredField} K
   * @param {{fields?: K[]}} [options]
   * @returns {Promise<AppMessage[]|Array<ConfirmedFields<K>>>}
   */
  async confirmed({ fields } = {}) {
    if (fields) return this.#confirmedFields(CONFIRMED, fields);
    return this.#find(CONFIRMED);
  }

  /**
   * @template {StoredField} K
   * @param {StorageQuery} query - one matching only confirmed records
   * @param {K[]} fields
   * @returns {Promise<Array<ConfirmedFields<K>>>}
   */
  async #confirmedFields(query, fields) {
    // consensus: confirmed-fields-required
    return this.#records.find(query, { fields, required: requiredAmong(fields, CONFIRMED_REQUIRED) });
  }

  /**
   * The confirmed messages paid from one height to another, both included, in the
   * order the chain paid them: by height, then by position in the block.
   * @param {{fromHeight: number, toHeight: number}} range
   * @returns {Promise<AppMessage[]>}
   */
  async confirmedByHeight({ fromHeight, toHeight }) {
    if (!Number.isInteger(fromHeight) || !Number.isInteger(toHeight)) {
      throw new Error('AppMessages: a height range is two integer heights');
    }
    return this.#find({ ...CONFIRMED, height: { gte: fromHeight, lte: toHeight } }, { sort: { height: 1, txIndex: 1 } });
  }

  /**
   * The hash and name of every confirmed message, read without the contents.
   * @returns {Promise<Array<{hash: string, name: string|null}>>}
   */
  async confirmedSummaries() {
    const stored = await this.#records.find(CONFIRMED, { fields: ['hash', 'appSpecifications'] });
    return stored.map((s) => {
      const name = s.appSpecifications?.['name'];
      return { hash: s.hash, name: typeof name === 'string' ? name : null };
    });
  }

  /**
   * @param {string[]} hashes
   * @returns {Promise<AppMessage[]>}
   */
  async confirmedByHashes(hashes) {
    if (hashes.length === 0) return [];
    return this.#find({ ...CONFIRMED, hash: { in: hashes } });
  }

  /**
   * The confirmed messages under names, in any letter case.
   * @param {Iterable<string>} names
   * @returns {Promise<AppMessage[]>}
   */
  async confirmedNamed(names) {
    const keys = [...new Set([...names].map(nameKeyOf))];
    if (keys.length === 0) return [];
    return this.#find({ ...CONFIRMED, nameKey: { in: keys } });
  }

  /**
   * The confirmed messages whose spec is of a version, mined before a chain
   * position when one is given: a message decided late on one node and early
   * on another meets the same uses.
   * @overload
   * @param {number} version the spec version
   * @param {{before?: {height: number, txIndex?: number|undefined}|null|undefined}} [options]
   * @returns {Promise<AppMessage[]>}
   */
  /**
   * The confirmed messages whose spec is of a version, as the named fields
   * alone, each record checked on those fields.
   * @template {StoredField} K
   * @overload
   * @param {number} version the spec version
   * @param {{before?: {height: number, txIndex?: number|undefined}|null|undefined, fields: K[]}} options
   * @returns {Promise<Array<ConfirmedFields<K>>>}
   */
  /**
   * @template {StoredField} K
   * @param {number} version
   * @param {{before?: {height: number, txIndex?: number|undefined}|null|undefined, fields?: K[]}} [options]
   * @returns {Promise<AppMessage[]|Array<ConfirmedFields<K>>>}
   */
  async confirmedOfSpecVersion(version, { before = null, fields } = {}) {
    /** @type {StorageQuery & {or?: StorageQuery[]}} */
    const query = { ...CONFIRMED, 'appSpecifications.version': version };
    if (before) {
      query.or = [
        { height: { lt: before.height } },
        ...(Number.isInteger(before.txIndex) ? [{ height: before.height, txIndex: { lt: before.txIndex } }] : []),
      ];
    }
    if (fields) return this.#confirmedFields(query, fields);
    return this.#find(query);
  }

  /**
   * The confirmed messages a v1 query route serves: by hash, owner and name,
   * each optional.
   * @param {AppFilter} [filter]
   * @returns {Promise<AppMessage[]>}
   */
  async confirmedFind(filter = {}) {
    return this.#find(confirmedQuery(filter));
  }

  /**
   * How many confirmed messages a v1 query route's filter matches.
   * @param {AppFilter} [filter]
   * @returns {Promise<number>}
   */
  async confirmedCount(filter = {}) {
    return this.#provider.count(AppMessages.STORE, confirmedQuery(filter));
  }

  /**
   * The hashes of every confirmed message.
   * @returns {Promise<Set<string>>}
   */
  async confirmedHashes() {
    const stored = await this.#records.find(CONFIRMED, { fields: ['hash'] });
    return new Set(stored.map((s) => s.hash));
  }
}

/**
 * @param {AppFilter} [filter]
 * @returns {Record<string, unknown>}
 */
function confirmedQuery({ hash, owner, name } = {}) {
  /** @type {StorageQuery & {hash?: string, nameKey?: string}} */
  const query = { ...CONFIRMED };
  if (hash !== undefined) query.hash = hash;
  if (owner !== undefined) query['appSpecifications.owner'] = owner;
  if (name !== undefined) query.nameKey = nameKeyOf(name);
  return query;
}

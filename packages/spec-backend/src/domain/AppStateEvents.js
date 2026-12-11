import { asError } from '@runonflux/flux-spec/internal';
import { StorageProvider } from '../provider/StorageProvider.js';
import {
  readRecord, required, optional, isString, isDate, isNumber, orNull,
} from '../provider/fieldChecks.js';
import {
  resolveRules, runningSetStages, runningRowStages, RUNNING_COUNT_STAGES,
} from './runningSet.js';

/** @import { StorageIndex } from '../provider/types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */
/** @import { AnnouncedValue, RunningRow, RunningSetRead } from './types.js' */

/** @param {unknown} value @returns {value is AnnouncedValue} */
function isAnnounced(value) {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isAnnounced);
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.values(value).every(isAnnounced);
}
/** @param {unknown} value @returns {value is 'active'|'draining'|'stopping'} */
const isState = (value) => value === 'active' || value === 'draining' || value === 'stopping';

/** @type {FieldChecks<RunningRow>} */
const ROW_CHECKS = Object.freeze({
  name: required(isString),
  hash: optional(isAnnounced),
  ip: required(isString),
  outpoint: required(orNull(isString)),
  broadcastedAt: required(isDate),
  runningSince: optional(isAnnounced),
  osUptime: optional(isAnnounced),
  staticIp: optional(isAnnounced),
  state: required(isState),
  replica: required(orNull(isString)),
  meshCa: required(isAnnounced),
  meshVoucher: required(isAnnounced),
  meshPort: required(isAnnounced),
  meshMtu: required(isAnnounced),
  meshAnchor: required(isAnnounced),
  expireAt: required(isDate),
});

/** @type {FieldChecks<{_id: AnnouncedValue, count: number}>} */
const COUNT_CHECKS = Object.freeze({
  _id: required(isAnnounced),
  count: required(isNumber),
});

/**
 * The app state events: the signed events nodes gossip about the apps they run
 * (`apprunning` announcements, `appremoved` removals), the node-down
 * certificates (`nodedown`) and the address moves (`ipchanged`), one record per
 * event, stored through a StorageProvider that runs aggregation pipelines.
 *
 * Its reads answer the running set (runningSet.js states its rules): which app
 * replicas run where now. The address rules a read applies are the node's,
 * decided before the read and handed in with it (RunningSetRules).
 *
 * Every stored event holds `ip`, `type`, `dedupKey`, a Date `broadcastedAt` and
 * a Date `expireAt`; an announcement holds `data.ip`, `data.apps` (an array of
 * `{name, hash, ...}`) and `appNames`, the names lowercased; a removal holds
 * `data.appName` (version 1) or `data.apps` (version 2, names) and
 * `removedNames`, the names lowercased; a certificate may hold a Date `since`.
 */
export class AppStateEvents {
  /** @type {string} */
  static STORE = 'appStateEvents';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['ip', 'type', 'dedupKey'], unique: true },
    { fields: ['type', 'expireAt'] },
    { fields: ['type', 'ip', 'expireAt'] },
    { fields: ['appNames', 'expireAt'], where: { type: 'apprunning' } },
    { fields: ['removedNames', 'expireAt'], where: { type: 'appremoved' } },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {{runningExpiryMs: number, nodeDownGraceMs: number}} */
  #timing;

  /** @type {(row: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{runningExpiryMs: number, nodeDownGraceMs: number,
   *   onUnreadable?: ((row: object, error: Error) => void)|undefined}} options
   *   `runningExpiryMs`: how long an announcement's rows hold; `nodeDownGraceMs`:
   *   how long after a certified drop the node's rows hold; `onUnreadable` is
   *   told of each answer row that fails its checks, which is left out
   */
  constructor(provider, options) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('AppStateEvents requires a StorageProvider instance');
    }
    const { runningExpiryMs, nodeDownGraceMs, onUnreadable = () => {} } = options ?? {};
    for (const [what, value] of Object.entries({ runningExpiryMs, nodeDownGraceMs })) {
      if (!Number.isFinite(value) || Number(value) < 0) throw new Error(`AppStateEvents: ${what} is a duration in milliseconds`);
    }
    this.#provider = provider;
    this.#timing = { runningExpiryMs: Number(runningExpiryMs), nodeDownGraceMs: Number(nodeDownGraceMs) };
    this.#onUnreadable = onUnreadable;
  }

  /** Creates the indexes the store's reads are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(AppStateEvents.STORE, AppStateEvents.INDEXES);
  }

  /**
   * The running rows: every app's, or narrowed to one app (by name without
   * case), the rows standing at one address, or those announced at one host.
   *
   * @param {RunningSetRead} read
   * @returns {Promise<RunningRow[]>}
   */
  async running(read) {
    const {
      now, appname = null, ip = null, host = null, excludeHashes = [],
    } = AppStateEvents.#checkRead(read);
    const rules = resolveRules(read.rules);
    // The rows standing at an address include those a move carried to it.
    const movedHere = ip ? [...rules.translate].filter(([, to]) => to === ip).map(([from]) => from) : [];
    const stored = await this.#provider.aggregate(AppStateEvents.STORE, [
      ...runningSetStages({
        now, appname, excludeHashes, ip: ip && movedHere.length ? [ip, ...movedHere] : ip, host, rules,
      }, this.#timing.nodeDownGraceMs),
      ...runningRowStages(this.#timing),
    ]);
    const rows = this.#read(stored, ROW_CHECKS);
    // A row a move carried away from the address asked about no longer stands there.
    return ip && rules.translate.size ? rows.filter((row) => row.ip === ip) : rows;
  }

  /**
   * How many replicas of each app run, by name lowercased: every spelling of
   * one name counted together.
   *
   * @param {Pick<RunningSetRead, 'now'|'rules'|'excludeHashes'>} read
   * @returns {Promise<Map<string, number>>}
   */
  async runningCounts(read) {
    const { now, excludeHashes = [] } = AppStateEvents.#checkRead(read);
    const rules = resolveRules(read.rules);
    const stored = await this.#provider.aggregate(AppStateEvents.STORE, [
      ...runningSetStages({
        now, appname: null, excludeHashes, ip: null, host: null, rules,
      }, this.#timing.nodeDownGraceMs),
      ...RUNNING_COUNT_STAGES,
    ]);
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const { _id, count } of this.#read(stored, COUNT_CHECKS)) {
      const key = String(_id).toLowerCase();
      // consensus: running-set-count-spellings-summed
      counts.set(key, (counts.get(key) ?? 0) + count);
    }
    return counts;
  }

  /**
   * @template {RunningSetRead|Pick<RunningSetRead, 'now'|'rules'|'excludeHashes'>} T
   * @param {T} read
   * @returns {T}
   */
  static #checkRead(read) {
    if (!(read?.now instanceof Date) || Number.isNaN(read.now.getTime())) {
      throw new Error('AppStateEvents: a read states the instant it is read at (now, a Date)');
    }
    return read;
  }

  /**
   * @template {object} R
   * @param {object[]} stored
   * @param {FieldChecks<R>} checks
   * @returns {Array<Pick<R, keyof R & string>>}
   */
  #read(stored, checks) {
    /** @type {Array<Pick<R, keyof R & string>>} */
    const read = [];
    for (const row of stored) {
      try {
        read.push(readRecord(row, checks, `${AppStateEvents.STORE}: a running row`));
      } catch (error) {
        this.#onUnreadable(row, asError(error));
      }
    }
    return read;
  }
}

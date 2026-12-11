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
/** @import { SignedStateBroadcast, ServedBroadcast, InstallErrorRow, InstallingClaimRow, ClaimRelease } from './types.js' */
/** @import { StorageRecord } from '../provider/types.js' */

const INSTALL_ERROR = 'appinstallingerror';
const INSTALLING = 'appinstalling';

/** @param {unknown} value @returns {value is AnnouncedValue} */
function isAnnounced(value) {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isAnnounced);
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.values(value).every(isAnnounced);
}
/** @param {unknown} value @returns {value is import('./types.js').AnnouncedObject} */
const isAnnouncedObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && isAnnounced(value);
/** @param {unknown} value @returns {value is string} */
const isNamed = (value) => typeof value === 'string' && value.length > 0;
/** @param {unknown} value @returns {value is number} */
const isInstant = (value) => typeof value === 'number' && Number.isFinite(value);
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

/** @type {FieldChecks<InstallErrorRow>} */
const INSTALL_ERROR_CHECKS = Object.freeze({
  name: required(isString),
  hash: required(isString),
  ip: required(isString),
  error: required(isString),
  broadcastedAt: required(isDate),
  expireAt: required(isDate),
});

/** @type {FieldChecks<InstallingClaimRow>} */
const CLAIM_CHECKS = Object.freeze({
  name: required(isString),
  ip: required(isString),
  replica: required(orNull(isString)),
  announcedAt: optional(isDate),
  broadcastedAt: required(isDate),
  expireAt: required(isDate),
});

/** @type {FieldChecks<{nameKey: string}>} */
const NAME_KEY_CHECKS = Object.freeze({ nameKey: required(isString) });

/** @type {FieldChecks<ServedBroadcast>} */
const SERVED_CHECKS = Object.freeze({
  version: required(isNumber),
  timestamp: required(isNumber),
  pubKey: required(isString),
  signature: required(isString),
  data: required(isAnnouncedObject),
  broadcastedAt: required(isDate),
  receivedAt: required(isDate),
  expireAt: optional(isDate),
});

/** @type {FieldChecks<{_id: AnnouncedValue, count: number}>} */
const COUNT_CHECKS = Object.freeze({
  _id: required(isAnnounced),
  count: required(isNumber),
});

/**
 * The app state events: the signed events nodes gossip about the apps they run
 * (`apprunning` announcements, `appremoved` removals), the install errors they
 * report (`appinstallingerror`), their claims on apps they are installing
 * (`appinstalling`), the node-down certificates (`nodedown`) and the address
 * moves (`ipchanged`), one record per subject, stored through a
 * StorageProvider that runs aggregation pipelines.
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
 *
 * An install error is one record per node, app and spec hash, and a claim one
 * per node, app and replica (an untagged claim is the app's alone): the signed
 * broadcast whole (`data`, `envelope`), with `nameKey` (the app's name
 * lowercased), the instant this node took it (`receivedAt`), and an error's
 * `hash` or a claim's `replica` and `announcedAt`. Of two broadcasts of one
 * subject the store keeps the newer by `broadcastedAt`, however they arrive;
 * its expiry runs from `broadcastedAt`.
 *
 * A claim is settled inside the store: a withdrawal removes the sender's claims
 * sent at or before it; a running announcement naming the app, a removal of
 * it and an install error about it remove the node's claims on it sent at or
 * before them. A later claim always stands.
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
    { fields: ['type', 'broadcastedAt'] },
    { fields: ['nameKey', 'hash', 'expireAt'], where: { type: INSTALL_ERROR } },
    { fields: ['hash', 'expireAt'], where: { type: INSTALL_ERROR } },
    { fields: ['nameKey', 'expireAt'], where: { type: INSTALLING } },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {{runningExpiryMs: number, nodeDownGraceMs: number, installingExpiryMs: number, installErrorExpiryMs: number}} */
  #timing;

  /** @type {(row: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{runningExpiryMs: number, nodeDownGraceMs: number, installingExpiryMs: number,
   *   installErrorExpiryMs: number, onUnreadable?: ((row: object, error: Error) => void)|undefined}} options
   *   `runningExpiryMs`: how long an announcement's rows hold; `nodeDownGraceMs`:
   *   how long after a certified drop the node's rows hold; `installingExpiryMs`:
   *   how long a claim holds; `installErrorExpiryMs`: how long an install error
   *   holds; `onUnreadable` is told of each answer row that fails its checks,
   *   which is left out
   */
  constructor(provider, options) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('AppStateEvents requires a StorageProvider instance');
    }
    const {
      runningExpiryMs, nodeDownGraceMs, installingExpiryMs, installErrorExpiryMs, onUnreadable = () => {},
    } = options ?? {};
    for (const [what, value] of Object.entries({
      runningExpiryMs, nodeDownGraceMs, installingExpiryMs, installErrorExpiryMs,
    })) {
      if (!Number.isFinite(value) || Number(value) < 0) throw new Error(`AppStateEvents: ${what} is a duration in milliseconds`);
    }
    this.#provider = provider;
    this.#timing = {
      runningExpiryMs: Number(runningExpiryMs),
      nodeDownGraceMs: Number(nodeDownGraceMs),
      installingExpiryMs: Number(installingExpiryMs),
      installErrorExpiryMs: Number(installErrorExpiryMs),
    };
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
   * Records a node's install error, unless the store holds one of the same
   * node, app and spec at least as new.
   *
   * @param {SignedStateBroadcast} broadcast - a verified `fluxappinstallingerror` broadcast
   * @param {Date} receivedAt - when this node took it
   * @returns {Promise<boolean>} whether it was recorded
   */
  async recordInstallError(broadcast, receivedAt) {
    return (await this.recordInstallErrors([broadcast], receivedAt)) === 1;
  }

  /**
   * Records nodes' install errors, each as recordInstallError records one.
   *
   * @param {readonly SignedStateBroadcast[]} broadcasts
   * @param {Date} receivedAt
   * @returns {Promise<number>} how many were recorded
   */
  async recordInstallErrors(broadcasts, receivedAt) {
    const writes = broadcasts.map((broadcast) => {
      const { data } = AppStateEvents.#checkBroadcast(broadcast, receivedAt, { named: ['name', 'hash'], text: ['error'] });
      const name = String(data['name']);
      const hash = String(data['hash']);
      return this.#eventWrite(INSTALL_ERROR, `${name}:${hash}`, broadcast, receivedAt, this.#timing.installErrorExpiryMs, {
        nameKey: name.toLowerCase(), hash,
      });
    });
    const recorded = await this.#provider.replaceNewer(AppStateEvents.STORE, 'broadcastedAt', writes);
    // consensus: install-error-settles-claims
    await this.#settleClaims(broadcasts.map(({ data }) => ({
      ip: String(data['ip']), at: new Date(Number(data['broadcastedAt'])), apps: [{ name: String(data['name']) }],
    })));
    return recorded;
  }

  /**
   * The install errors standing at an instant: every app's, or one app's by
   * name without case.
   *
   * @param {{now: Date, appname?: ?string}} read
   * @returns {Promise<InstallErrorRow[]>}
   */
  async installErrors(read) {
    const { now, appname = null } = AppStateEvents.#checkRead(read);
    const stored = await this.#provider.find(AppStateEvents.STORE, {
      type: INSTALL_ERROR,
      ...(appname === null ? {} : { nameKey: String(appname).toLowerCase() }),
      expireAt: { gt: now },
    }, { fields: ['ip', 'broadcastedAt', 'expireAt', 'data'] });
    const rows = stored.map((row) => {
      const data = isAnnouncedObject(row['data']) ? row['data'] : {};
      return {
        name: data['name'], hash: data['hash'], ip: row['ip'], error: data['error'], broadcastedAt: row['broadcastedAt'], expireAt: row['expireAt'],
      };
    });
    return this.#read(rows, INSTALL_ERROR_CHECKS);
  }

  /**
   * How many nodes' install errors about one spec stand at an instant.
   *
   * @param {{now: Date, hash: string}} read
   * @returns {Promise<number>}
   */
  async installErrorCount(read) {
    const { now, hash } = AppStateEvents.#checkRead(read);
    return this.#provider.count(AppStateEvents.STORE, { type: INSTALL_ERROR, hash: String(hash), expireAt: { gt: now } });
  }

  /**
   * Removes the install errors reported about an app of a name (as spelled):
   * every one, or with `keepHash` those about its other specs.
   *
   * @param {string} name
   * @param {{keepHash?: ?string}} [options]
   * @returns {Promise<number>} how many were removed
   */
  async removeInstallErrors(name, { keepHash = null } = {}) {
    return this.#provider.remove(AppStateEvents.STORE, {
      type: INSTALL_ERROR,
      nameKey: String(name).toLowerCase(),
      'data.name': String(name),
      ...(keepHash === null ? {} : { hash: { ne: String(keepHash) } }),
    });
  }

  /**
   * The install errors a syncing peer is served: those broadcast after an
   * instant, oldest first, each as its node signed it.
   *
   * @param {Date} after
   * @returns {Promise<ServedBroadcast[]>}
   */
  async installErrorsSince(after) {
    return this.#served(INSTALL_ERROR, after, { withExpiry: true });
  }

  /**
   * Takes a node's `fluxappinstalling` broadcast: a claim is recorded unless
   * the store holds one of the same node, app and replica at least as new; a
   * withdrawal (version 2, `withdrawn`) removes the sender's claims sent at or
   * before it, its replica's when it names one, every replica's otherwise.
   *
   * @param {SignedStateBroadcast} broadcast - a verified `fluxappinstalling` broadcast
   * @param {Date} receivedAt - when this node took it
   * @returns {Promise<boolean>} for a claim, whether it was recorded; for a
   *   withdrawal, whether no claim it names is newer than it
   */
  async recordInstalling(broadcast, receivedAt) {
    AppStateEvents.#checkBroadcast(broadcast, receivedAt, { named: ['name'] });
    if (!AppStateEvents.#withdraws(broadcast)) return (await this.recordInstallingBatch([broadcast], receivedAt)) === 1;
    const { data } = broadcast;
    const at = new Date(Number(data['broadcastedAt']));
    const newer = await this.#provider.count(AppStateEvents.STORE, {
      ...AppStateEvents.#claimsOf(String(data['ip']), { name: String(data['name']), replica: AppStateEvents.#replicaOf(data) }),
      broadcastedAt: { gt: at },
    });
    await this.recordInstallingBatch([broadcast], receivedAt);
    return newer === 0;
  }

  /**
   * Takes nodes' `fluxappinstalling` broadcasts, each as recordInstalling
   * takes one: the claims first, then the withdrawals, so a claim and its
   * withdrawal in one list settle by when they were sent.
   *
   * @param {readonly SignedStateBroadcast[]} broadcasts
   * @param {Date} receivedAt
   * @returns {Promise<number>} the claims recorded and the withdrawals taken
   */
  async recordInstallingBatch(broadcasts, receivedAt) {
    broadcasts.forEach((broadcast) => AppStateEvents.#checkBroadcast(broadcast, receivedAt, { named: ['name'] }));
    const withdrawals = broadcasts.filter((broadcast) => AppStateEvents.#withdraws(broadcast));
    const writes = broadcasts.filter((broadcast) => !AppStateEvents.#withdraws(broadcast)).map((broadcast) => {
      const { data } = broadcast;
      const name = String(data['name']);
      const replica = AppStateEvents.#replicaOf(data);
      const announcedAt = data['announcedAt'];
      return this.#eventWrite(INSTALLING, AppStateEvents.#claimKey(name, replica), broadcast, receivedAt, this.#timing.installingExpiryMs, {
        nameKey: name.toLowerCase(),
        replica,
        ...(isInstant(announcedAt) ? { announcedAt: new Date(announcedAt) } : {}),
      });
    });
    const recorded = await this.#provider.replaceNewer(AppStateEvents.STORE, 'broadcastedAt', writes);
    await this.#settleClaims(withdrawals.map(({ data }) => ({
      ip: String(data['ip']),
      at: new Date(Number(data['broadcastedAt'])),
      apps: [{ name: String(data['name']), replica: AppStateEvents.#replicaOf(data) }],
    })));
    return recorded + withdrawals.length;
  }

  /**
   * Removes the claims a running announcement or a removal settles.
   *
   * @param {ClaimRelease} release
   * @returns {Promise<number>} how many were removed
   */
  async releaseClaims(release) {
    const { ip, at, apps } = release ?? {};
    if (!isNamed(ip) || !(at instanceof Date) || Number.isNaN(at.getTime()) || !Array.isArray(apps)
      || !apps.every((app) => isNamed(app?.name) && (app.replica === undefined || app.replica === null || isString(app.replica)))) {
      throw new Error('AppStateEvents: a release names its node (ip), its instant (at, a Date) and the apps it settles');
    }
    return this.#settleClaims([release]);
  }

  /**
   * Removes this node's own claim on an app, for one replica (null for the
   * untagged claim), whenever it was sent.
   *
   * @param {string} name
   * @param {string} ip
   * @param {?string} [replica]
   * @returns {Promise<number>} how many were removed
   */
  async removeClaim(name, ip, replica = null) {
    return this.#provider.remove(AppStateEvents.STORE, {
      ip: String(ip), type: INSTALLING, dedupKey: AppStateEvents.#claimKey(String(name), replica),
    });
  }

  /**
   * The claims standing at an instant: every app's, or one app's by name
   * without case.
   *
   * @param {{now: Date, appname?: ?string}} read
   * @returns {Promise<InstallingClaimRow[]>}
   */
  async installingClaims(read) {
    const { now, appname = null } = AppStateEvents.#checkRead(read);
    const stored = await this.#provider.find(AppStateEvents.STORE, {
      type: INSTALLING,
      ...(appname === null ? {} : { nameKey: String(appname).toLowerCase() }),
      expireAt: { gt: now },
    }, { fields: ['ip', 'replica', 'announcedAt', 'broadcastedAt', 'expireAt', 'data'] });
    const rows = stored.map((row) => {
      const data = isAnnouncedObject(row['data']) ? row['data'] : {};
      return {
        name: data['name'],
        ip: row['ip'],
        replica: row['replica'],
        ...(row['announcedAt'] === undefined ? {} : { announcedAt: row['announcedAt'] }),
        broadcastedAt: row['broadcastedAt'],
        expireAt: row['expireAt'],
      };
    });
    return this.#read(rows, CLAIM_CHECKS);
  }

  /**
   * How many claims on each app stand at an instant, by name lowercased: every
   * spelling of one name counted together.
   *
   * @param {{now: Date}} read
   * @returns {Promise<Map<string, number>>}
   */
  async installingCounts(read) {
    const { now } = AppStateEvents.#checkRead(read);
    // Every claim holds a name: bounding nameKey lets the claims' partial index answer without reading a record.
    const stored = await this.#provider.find(AppStateEvents.STORE, { type: INSTALLING, nameKey: { gt: '' }, expireAt: { gt: now } }, { fields: ['nameKey'] });
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const { nameKey } of this.#read(stored, NAME_KEY_CHECKS)) counts.set(nameKey, (counts.get(nameKey) ?? 0) + 1);
    return counts;
  }

  /**
   * The claims a syncing peer is served: those broadcast after an instant,
   * oldest first, each as its node signed it.
   *
   * @param {Date} after
   * @returns {Promise<ServedBroadcast[]>}
   */
  async installingSince(after) {
    return this.#served(INSTALLING, after, { withExpiry: false });
  }

  /**
   * @param {readonly ClaimRelease[]} releases
   * @returns {Promise<number>}
   */
  async #settleClaims(releases) {
    const settled = releases.map(({ ip, at, apps }) => ({
      // consensus: claim-settled-at-or-before
      broadcastedAt: { lte: at },
      ...(apps.length === 0
        ? { ip, type: INSTALLING }
        : { or: apps.map(({ name, replica = null }) => AppStateEvents.#claimsOf(ip, { name, replica })) }),
    }));
    if (settled.length === 0) return 0;
    return this.#provider.remove(AppStateEvents.STORE, settled.length === 1 ? settled[0] ?? {} : { or: settled });
  }

  /**
   * A node's claims on an app: one replica's, or every replica's when none is named.
   * @param {string} ip
   * @param {{name: string, replica: ?string}} app
   * @returns {StorageRecord}
   */
  static #claimsOf(ip, { name, replica }) {
    return {
      ip,
      type: INSTALLING,
      nameKey: name.toLowerCase(),
      'data.name': name,
      // consensus: claim-release-of-one-replica
      ...(replica === null ? {} : { replica }),
    };
  }

  /**
   * A claim's subject within its node: the app's name, and the replica it claims.
   * @param {string} name
   * @param {?string} replica
   * @returns {string}
   */
  static #claimKey(name, replica) {
    // consensus: claim-per-replica
    return replica === null ? name : `${name}:${replica}`;
  }

  /** @param {SignedStateBroadcast} broadcast */
  static #withdraws({ data }) {
    return data['version'] === 2 && data['withdrawn'] === true;
  }

  /**
   * @param {import('./types.js').AnnouncedObject} data
   * @returns {?string}
   */
  static #replicaOf(data) {
    const replica = data['replica'];
    return typeof replica === 'string' ? replica : null;
  }

  /**
   * @param {string} type
   * @param {Date} after
   * @param {{withExpiry: boolean}} options - whether a served broadcast carries its expiry
   * @returns {Promise<ServedBroadcast[]>}
   */
  async #served(type, after, { withExpiry }) {
    if (!(after instanceof Date) || Number.isNaN(after.getTime())) {
      throw new Error('AppStateEvents: a sync answer states the instant it answers from (a Date)');
    }
    const stored = await this.#provider.find(
      AppStateEvents.STORE,
      { type, broadcastedAt: { gt: after } },
      { fields: ['envelope', 'data', 'broadcastedAt', 'receivedAt', 'expireAt'], sort: { broadcastedAt: 1 } },
    );
    const served = stored.map((row) => {
      const envelope = isAnnouncedObject(row['envelope']) ? row['envelope'] : {};
      return {
        version: envelope['version'],
        timestamp: envelope['timestamp'],
        pubKey: envelope['pubKey'],
        signature: envelope['signature'],
        data: row['data'],
        broadcastedAt: row['broadcastedAt'],
        receivedAt: row['receivedAt'],
        ...(withExpiry ? { expireAt: row['expireAt'] } : {}),
      };
    });
    return this.#read(served, SERVED_CHECKS);
  }

  /**
   * The write of one signed event as the record of its subject.
   *
   * @param {string} type
   * @param {string} dedupKey
   * @param {SignedStateBroadcast} broadcast
   * @param {Date} receivedAt
   * @param {number} expiryMs
   * @param {StorageRecord} fields - the fields its reads find it by
   * @returns {{query: StorageRecord, record: StorageRecord}}
   */
  #eventWrite(type, dedupKey, broadcast, receivedAt, expiryMs, fields) {
    const {
      version, timestamp, pubKey, signature, data,
    } = broadcast;
    const ip = String(data['ip']);
    const at = Number(data['broadcastedAt']);
    return {
      query: { ip, type, dedupKey },
      record: {
        ip,
        type,
        dedupKey,
        ...fields,
        broadcastedAt: new Date(at),
        expireAt: new Date(at + expiryMs),
        receivedAt,
        data,
        envelope: {
          version, timestamp, pubKey, signature,
        },
      },
    };
  }

  /**
   * @param {SignedStateBroadcast} broadcast
   * @param {Date} receivedAt
   * @param {{named: readonly string[], text?: readonly string[]}} fields - the message's
   *   fields naming its subject (non-empty strings), and those it says (strings)
   * @returns {SignedStateBroadcast}
   */
  static #checkBroadcast(broadcast, receivedAt, { named, text = [] }) {
    if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) {
      throw new Error('AppStateEvents: a write states when this node took the broadcast (receivedAt, a Date)');
    }
    const envelopeHolds = isInstant(broadcast?.version) && isInstant(broadcast.timestamp)
      && isString(broadcast.pubKey) && isString(broadcast.signature);
    const data = broadcast?.data;
    if (!envelopeHolds || !isAnnouncedObject(data)) {
      throw new Error('AppStateEvents: a broadcast is a signed envelope around its message (data)');
    }
    if (!isNamed(data['ip']) || !isInstant(data['broadcastedAt'])
      || !named.every((field) => isNamed(data[field])) || !text.every((field) => isString(data[field]))) {
      throw new Error(`AppStateEvents: a ${String(data['type'])} message holds ip, broadcastedAt, ${[...named, ...text].join(', ')}`);
    }
    return broadcast;
  }

  /**
   * @template {{now: Date}} T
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
        read.push(readRecord(row, checks, `${AppStateEvents.STORE}: an answer row`));
      } catch (error) {
        this.#onUnreadable(row, asError(error));
      }
    }
    return read;
  }
}

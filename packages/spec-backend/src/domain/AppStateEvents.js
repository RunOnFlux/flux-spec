import { asError } from '@runonflux/flux-spec/internal';
import { StorageProvider } from '../provider/StorageProvider.js';
import {
  readRecord, required, optional, isString, isDate, isInstant, isNumber, orNull,
} from '../provider/fieldChecks.js';
import {
  resolveRules, runningSetStages, runningRowStages, RUNNING_COUNT_STAGES,
} from './runningSet.js';
import { isSignedEnvelope, envelopeOf, signerCollateral } from './signedEnvelope.js';

/** @import { StorageIndex } from '../provider/types.js' */
/** @import { FieldChecks } from '../provider/types.js' */
/** @import { AnnouncedValue, RunningRow, RunningSetRead } from './types.js' */
/** @import { SignedStateBroadcast, ServedBroadcast, ServedRow, InstallErrorRow, InstallingClaimRow, ClaimRelease } from './types.js' */
/** @import { StorageRecord, StorageQuery, MergeOrderField, MergeWrite, AggregationStage } from '../provider/types.js' */
/** @import { StateEventRow, StateEventEnvelope, RunningAnnouncement, StateMessageWrite, NodeDownWrite, GrantWorld, SignedHolder } from './types.js' */

const INSTALL_ERROR = 'appinstallingerror';
const INSTALLING = 'appinstalling';
const RUNNING = 'apprunning';
const REMOVED = 'appremoved';
const MOVED = 'ipchanged';
const RELEASED = 'addressreleased';
const ALIVE = 'nodealive';
const NODE_DOWN = 'nodedown';
const MASTERLEASE = 'masterlease';
const GRANT_GENERATION = 'grantgeneration';

// The types a running sync answer serves whatever their age: records published
// once that a node rejoining after the freshness floor can receive no other way.
// consensus: state-sync-whatever-age
const SERVED_WHATEVER_THEIR_AGE = Object.freeze([MASTERLEASE, GRANT_GENERATION, NODE_DOWN, ALIVE]);

/** @type {readonly MergeOrderField[]} */
const BY_BROADCAST = Object.freeze([{ field: 'broadcastedAt', absent: new Date(0) }]);

// consensus: masterlease-order
/** @type {readonly MergeOrderField[]} */
const MASTERLEASE_ORDER = Object.freeze([
  { field: 'proofRank', absent: 0 },
  { field: 'data.epoch', absent: -1 },
  { field: 'broadcastedAt', absent: new Date(0) },
]);

// A recorded move's fields its readers follow it by.
// consensus: move-fields-signer
const MOVE_FIELDS = Object.freeze(['ip', 'broadcastedAt', 'data.newIP', 'data.version', 'envelope.pubKey', 'envelope.from']);

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isPlainObject = (value) => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** @typedef {{[key: string]: ProjectionTree|true}} ProjectionTree */

/**
 * The fields of a record a MongoDB inclusion projection of `paths` keeps, in
 * the record's own field order: a path through an object keeps the fields it
 * names, one through an array keeps each object element's (and each nested
 * array's) and drops every other element, and one through any other value
 * keeps nothing.
 * @param {StorageRecord} record
 * @param {readonly string[]} paths
 * @returns {StateEventRow}
 */
function projected(record, paths) {
  /** @type {ProjectionTree} */
  const tree = {};
  for (const path of paths) {
    const keys = path.split('.');
    /** @type {ProjectionTree} */
    let node = tree;
    keys.forEach((key, i) => {
      if (i === keys.length - 1) node[key] = true;
      else {
        const next = node[key];
        if (next === true) return;
        const child = next ?? {};
        node[key] = child;
        node = child;
      }
    });
  }
  /**
   * @param {Record<string, unknown>} value
   * @param {ProjectionTree} names
   * @returns {Record<string, unknown>}
   */
  const keep = (value, names) => {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [key, held] of Object.entries(value)) {
      const named = names[key];
      if (named === undefined || held === undefined) continue;
      if (named === true) out[key] = held;
      else if (Array.isArray(held)) out[key] = keepEach(held, named);
      else if (isPlainObject(held)) out[key] = keep(held, named);
    }
    return out;
  };
  /**
   * @param {unknown[]} list
   * @param {ProjectionTree} names
   * @returns {unknown[]}
   */
  const keepEach = (list, names) => {
    /** @type {unknown[]} */
    const kept = [];
    for (const element of list) {
      if (Array.isArray(element)) kept.push(keepEach(element, names));
      // consensus: projection-drops-array-scalars
      else if (isPlainObject(element)) kept.push(keep(element, names));
    }
    return kept;
  };
  return keep(record, tree);
}

/**
 * The top-level fields a projection of `paths` reads.
 * @param {readonly string[]} paths
 * @returns {string[]}
 */
const rootsOf = (paths) => [...new Set(paths.map((path) => String(path.split('.')[0])))];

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

/** @type {FieldChecks<ServedRow>} */
const SERVED_CHECKS = Object.freeze({
  envelope: required(isSignedEnvelope),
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
 * A row keeps the envelope of the message it holds in the form it was signed:
 * version 1 under the node's public key, version 2 under its collateral and its
 * runtime key's certificate. An announcement and a removal also hold `outpoint`,
 * the collateral of the node that made it: the one a version 2 envelope names,
 * or the one the caller resolved, null when it is not known.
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
    // a row goes at its expireAt; a row whose expireAt holds no Date stays
    { fields: ['expireAt'], expireAfterSeconds: 0 },
    { fields: ['broadcastedAt'] },
    { fields: ['createdAt'] },
    { fields: ['data.newIP'], where: { type: MOVED } },
    { fields: ['subject'], where: { type: NODE_DOWN } },
    { fields: ['outpoint', 'broadcastedAt'] },
    { fields: ['type', 'dedupKey'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {{runningExpiryMs: number, nodeDownGraceMs: number, installingExpiryMs: number, installErrorExpiryMs: number, nodeRecordLifetimeMs: ?number}} */
  #timing;

  /** @type {(row: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{runningExpiryMs: number, nodeDownGraceMs: number, installingExpiryMs: number,
   *   installErrorExpiryMs: number, nodeRecordLifetimeMs?: number|undefined,
   *   onUnreadable?: ((row: object, error: Error) => void)|undefined}} options
   *   `runningExpiryMs`: how long an announcement's rows hold; `nodeDownGraceMs`:
   *   how long after a certified drop the node's rows hold; `installingExpiryMs`:
   *   how long a claim holds; `installErrorExpiryMs`: how long an install error
   *   holds; `nodeRecordLifetimeMs`: how long a node-down certificate and a
   *   node's alive record hold, which the store records only when it is given;
   *   `onUnreadable` is told of each answer row that fails its checks, which is
   *   left out
   */
  constructor(provider, options) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('AppStateEvents requires a StorageProvider instance');
    }
    const {
      runningExpiryMs, nodeDownGraceMs, installingExpiryMs, installErrorExpiryMs, nodeRecordLifetimeMs, onUnreadable = () => {},
    } = options ?? {};
    for (const [what, value] of Object.entries({
      runningExpiryMs, nodeDownGraceMs, installingExpiryMs, installErrorExpiryMs,
      ...(nodeRecordLifetimeMs === undefined ? {} : { nodeRecordLifetimeMs }),
    })) {
      if (!Number.isFinite(value) || Number(value) < 0) throw new Error(`AppStateEvents: ${what} is a duration in milliseconds`);
    }
    this.#provider = provider;
    this.#timing = {
      runningExpiryMs: Number(runningExpiryMs),
      nodeDownGraceMs: Number(nodeDownGraceMs),
      installingExpiryMs: Number(installingExpiryMs),
      installErrorExpiryMs: Number(installErrorExpiryMs),
      nodeRecordLifetimeMs: nodeRecordLifetimeMs === undefined ? null : Number(nodeRecordLifetimeMs),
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
   * Records nodes' running announcements (version 2 and 3, naming every app the
   * node runs), one row per address, newest by broadcast time: a newer
   * announcement's fields replace the row's, an older one's fill only those the
   * row lacks. With `receivedAt` each row is stamped with it either way.
   *
   * @param {readonly RunningAnnouncement[]} announcements
   * @param {{receivedAt?: Date|undefined}} [options]
   * @returns {Promise<boolean[]>} per announcement, whether it was newer than the row held
   */
  async recordRunning(announcements, { receivedAt } = {}) {
    if (receivedAt !== undefined) AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    const writes = announcements.map(({ broadcast, outpoint }) => {
      const data = broadcast?.data;
      const apps = isPlainObject(data) ? data['apps'] : undefined;
      if (!isPlainObject(data) || !isNamed(data['ip']) || !isInstant(data['broadcastedAt']) || !Array.isArray(apps)
        || !apps.every((app) => isPlainObject(app) && typeof app['name'] === 'string')
        || !(outpoint === null || isString(outpoint)) || !isSignedEnvelope(broadcast)) {
        throw new Error('AppStateEvents: a running announcement is a signed envelope around ip, broadcastedAt and the apps it names, with its outpoint or null');
      }
      const ip = String(data['ip']);
      const at = Number(data['broadcastedAt']);
      /** @type {MergeWrite} */
      const write = {
        query: { ip, type: RUNNING, dedupKey: 'v2' },
        record: {
          ip,
          outpoint: signerCollateral(broadcast, outpoint),
          type: RUNNING,
          dedupKey: 'v2',
          broadcastedAt: new Date(at),
          expireAt: new Date(at + this.#timing.runningExpiryMs),
          // consensus: running-names-lowercased
          appNames: apps.map((app) => String(/** @type {Record<string, unknown>} */ (app)['name']).toLowerCase()),
          data,
          envelope: envelopeOf(broadcast),
        },
        // consensus: running-received-stamp
        ...(receivedAt === undefined ? {} : { always: { receivedAt } }),
      };
      return write;
    });
    if (writes.length === 0) return [];
    return this.#provider.mergeNewer(AppStateEvents.STORE, BY_BROADCAST, writes);
  }

  /**
   * Records a node's removal of apps: one row per app it names (version 1), or
   * per message naming several (version 2), newest by broadcast time.
   *
   * @param {StateMessageWrite & {outpoint?: ?string}} write - `outpoint`: the
   *   collateral of the node that removed them, when the caller resolved it
   * @returns {Promise<boolean>} whether it was newer than the row held
   */
  async recordRemoved({
    message, envelope, outpoint = null, receivedAt,
  }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    const names = AppStateEvents.#removedNames(message);
    if (!isNamed(message['ip']) || !isInstant(message['broadcastedAt']) || names === null || !(outpoint === null || isString(outpoint))) {
      throw new Error('AppStateEvents: a removal holds ip, broadcastedAt and the apps it removes, with its outpoint or null');
    }
    const ip = String(message['ip']);
    const at = Number(message['broadcastedAt']);
    // consensus: removed-row-per-message
    const dedupKey = message['version'] === 2 ? `appremoved:v2:${at}` : `appremoved:${String(message['appName'])}`;
    return this.#mergeOne(BY_BROADCAST, {
      query: { ip, type: REMOVED, dedupKey },
      record: {
        ip,
        outpoint: signerCollateral(envelope, outpoint),
        type: REMOVED,
        dedupKey,
        broadcastedAt: new Date(at),
        expireAt: new Date(at + this.#timing.runningExpiryMs),
        // consensus: removed-names-lowercased
        removedNames: names.map((name) => name.toLowerCase()),
        envelope: envelope ?? null,
        data: message,
      },
      always: { receivedAt },
    });
  }

  /**
   * Records a node's move from one address to another: one row per address it
   * moved from, newest by broadcast time, holding the earliest move from that
   * address it has held (`firstMovedAt`).
   *
   * @param {StateMessageWrite} write
   * @returns {Promise<boolean>} whether it was newer than the row held
   */
  async recordMove({ message, envelope, receivedAt }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    if (!isNamed(message['oldIP']) || !isNamed(message['newIP']) || !isInstant(message['broadcastedAt'])) {
      throw new Error('AppStateEvents: a move holds oldIP, newIP and broadcastedAt');
    }
    const ip = String(message['oldIP']);
    const at = new Date(Number(message['broadcastedAt']));
    return this.#mergeOne(BY_BROADCAST, {
      query: { ip, type: MOVED, dedupKey: MOVED },
      record: {
        ip,
        type: MOVED,
        dedupKey: MOVED,
        broadcastedAt: at,
        expireAt: new Date(at.getTime() + this.#timing.runningExpiryMs),
        data: message,
        envelope: envelope ?? null,
      },
      always: { receivedAt },
      // consensus: move-first-moved-at
      min: { firstMovedAt: at },
    });
  }

  /**
   * Records a node's statement that it holds nothing from an address its
   * collateral moved away from: one row per released address (as given,
   * normalized by the caller), newest by broadcast time.
   *
   * @param {StateMessageWrite & {released: string}} write
   * @returns {Promise<boolean>} whether it was newer than the row held
   */
  async recordAddressReleased({
    message, envelope, released, receivedAt,
  }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    if (!isNamed(released) || !isInstant(message['broadcastedAt'])) {
      throw new Error('AppStateEvents: a release names the released address and holds broadcastedAt');
    }
    const dedupKey = `${RELEASED}:${released}`;
    const at = Number(message['broadcastedAt']);
    return this.#mergeOne(BY_BROADCAST, {
      query: { type: RELEASED, dedupKey },
      record: {
        // consensus: release-at-released-address
        ip: released,
        type: RELEASED,
        dedupKey,
        broadcastedAt: new Date(at),
        expireAt: new Date(at + this.#timing.runningExpiryMs),
        data: message,
        envelope: envelope ?? null,
      },
      always: { receivedAt },
    });
  }

  /**
   * Records a node's statement that it is alive: one row per announcing
   * outpoint, newest by broadcast time, held for the node record lifetime.
   *
   * @param {StateMessageWrite & {outpoint: string}} write
   * @returns {Promise<boolean>} whether it was newer than the row held
   */
  async recordNodeAlive({
    message, envelope, outpoint, receivedAt,
  }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    if (!isNamed(message['ip']) || !isNamed(outpoint) || !isInstant(message['broadcastedAt'])) {
      throw new Error('AppStateEvents: an alive record holds ip and broadcastedAt, with its announcer\'s outpoint');
    }
    const dedupKey = `${ALIVE}:${outpoint}`;
    const at = Number(message['broadcastedAt']);
    return this.#mergeOne(BY_BROADCAST, {
      query: { type: ALIVE, dedupKey },
      record: {
        ip: message['ip'],
        outpoint,
        type: ALIVE,
        dedupKey,
        broadcastedAt: new Date(at),
        // consensus: alive-record-lifetime
        expireAt: new Date(at + this.#nodeRecordLifetimeMs()),
        data: message,
        envelope: envelope ?? null,
      },
      always: { receivedAt },
    });
  }

  /**
   * The row key of a published grant record: one per app role and world it was
   * granted in.
   *
   * @param {string} identity
   * @param {string} role
   * @param {GrantWorld} world
   * @returns {string}
   */
  static masterleaseKey(identity, role, world) {
    // consensus: masterlease-world-row
    return `${MASTERLEASE}:${identity}/${role}@${world.generation}:${world.height ?? 'registration'}`;
  }

  /**
   * Records a published grant record in its row (masterleaseKey; its world is
   * its generation and generation height, the registration's when it states
   * neither): a record newer by proof rank, then epoch, then broadcast time
   * replaces the row's fields. The row never expires.
   *
   * @param {StateMessageWrite & {outpoint: ?string, proofRank: number, verified: ?boolean}} write
   *   `proofRank`: 0 for a held record whose term this node could not verify, 1
   *   otherwise; `verified`: the verdict on a held record's term, null for one
   *   carrying none
   * @returns {Promise<boolean>} whether it was newer than the row held
   */
  async recordMasterlease({
    message, envelope, outpoint, proofRank, verified, receivedAt,
  }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    if (!isNamed(message['ip']) || !isNamed(message['identity']) || !isNamed(message['role'])
      || !isInstant(message['broadcastedAt']) || !isInstant(proofRank)
      || !(verified === null || typeof verified === 'boolean') || !(outpoint === null || isString(outpoint))) {
      throw new Error('AppStateEvents: a grant record holds ip, identity, role and broadcastedAt, with its outpoint, proof rank and verdict');
    }
    const height = message['generationHeight'] ?? null;
    const world = { generation: Number(message['generation'] ?? 0), height: height === null ? null : Number(height) };
    const dedupKey = AppStateEvents.masterleaseKey(String(message['identity']), String(message['role']), world);
    return this.#mergeOne(MASTERLEASE_ORDER, {
      query: { type: MASTERLEASE, dedupKey },
      record: {
        ip: message['ip'],
        outpoint,
        type: MASTERLEASE,
        dedupKey,
        broadcastedAt: new Date(Number(message['broadcastedAt'])),
        envelope: envelope ?? null,
        data: message,
        proofRank,
        verified,
      },
      // consensus: masterlease-never-expires
      always: { receivedAt, expireAt: null },
    });
  }

  /**
   * Records a node-down certificate in its row, held for the node record
   * lifetime: added once, its fields set on every write.
   *
   * @param {NodeDownWrite} write
   * @returns {Promise<boolean>} whether the row was added
   */
  async recordNodeDown({
    dedupKey, certificate, ip, broadcastedAt, since, reason, death, envelope, receivedAt,
  }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    if (!isNamed(dedupKey) || !isPlainObject(certificate) || !isNamed(certificate['subject']) || !(ip === null || isString(ip)) || !isString(reason)
      || !isInstant(broadcastedAt) || !isInstant(since) || !(death === null || isInstant(death))) {
      throw new Error('AppStateEvents: a node-down record holds its key, certificate (with its subject), address, instants, reason and death');
    }
    const added = await this.#provider.addOrSet(AppStateEvents.STORE, [{
      query: { type: NODE_DOWN, dedupKey },
      add: { type: NODE_DOWN, dedupKey },
      set: {
        subject: certificate['subject'],
        ip,
        broadcastedAt: new Date(broadcastedAt),
        since: new Date(since),
        reason,
        death,
        expireAt: new Date(broadcastedAt + this.#nodeRecordLifetimeMs()),
        // consensus: node-down-certificate-whole
        data: { certificate },
        envelope: envelope ?? null,
        receivedAt,
      },
    }]);
    return added === 1;
  }

  /**
   * Records an owner generation record: one row per record (by its hash),
   * added once; every write stamps it received. One whose signer is verified
   * never expires. One whose signer this node cannot verify yet is held until
   * `holdUntil`, and is no owner's word until it is recorded again with its
   * signer; a record already verified stays so.
   *
   * @param {StateMessageWrite & {hash: string, signer: ?string, holdUntil?: Date|undefined}} write
   *   `signer`: the owner whose signature verified, or null for one held unverified, which states `holdUntil`
   * @returns {Promise<boolean>} whether the row was added
   */
  async recordGrantGeneration({
    message, envelope, hash, signer, holdUntil, receivedAt,
  }) {
    AppStateEvents.#checkInstant(receivedAt, 'receivedAt');
    if (!isNamed(message['identity']) || !isNamed(message['role']) || !isInstant(message['broadcastedAt'])
      || !isNamed(hash) || !(signer === null || isNamed(signer))) {
      throw new Error('AppStateEvents: a generation record holds identity, role and broadcastedAt, with its hash and signer');
    }
    if (signer === null) AppStateEvents.#checkInstant(holdUntil, 'holdUntil');
    const dedupKey = AppStateEvents.#generationKey(String(message['identity']), String(message['role']), hash);
    const added = await this.#provider.addOrSet(AppStateEvents.STORE, [{
      query: { type: GRANT_GENERATION, dedupKey },
      add: {
        type: GRANT_GENERATION,
        dedupKey,
        identity: message['identity'],
        role: message['role'],
        hash,
        broadcastedAt: new Date(Number(message['broadcastedAt'])),
        envelope: envelope ?? null,
        data: message,
        // consensus: generation-verified-stays
        ...(signer === null ? { signer, expireAt: holdUntil } : {}),
      },
      // consensus: generation-never-expires
      set: { receivedAt, ...(signer === null ? {} : { signer, expireAt: null }) },
    }]);
    return added === 1;
  }

  /**
   * Removes a generation record held unverified; one whose signer is verified stays.
   * @param {{identity: string, role: string, hash: string}} record
   * @returns {Promise<boolean>} whether it was removed
   */
  async removeUnverifiedGeneration({ identity, role, hash }) {
    const removed = await this.#provider.remove(AppStateEvents.STORE, {
      type: GRANT_GENERATION,
      dedupKey: AppStateEvents.#generationKey(identity, role, hash),
      // consensus: generation-removed-unverified
      signer: null,
    });
    return removed === 1;
  }

  /**
   * Whether a running row stands recorded at an address, of any age.
   * @param {string} ip
   * @returns {Promise<boolean>}
   */
  async hasRunningRow(ip) {
    // consensus: has-running-row-type
    return (await this.#provider.findOne(AppStateEvents.STORE, { ip: String(ip), type: RUNNING }, { fields: ['ip'] })) !== null;
  }

  /**
   * The running announcement recorded at an address as it was broadcast, the
   * envelope around the message, or null.
   * @param {string} ip
   * @returns {Promise<?Record<string, unknown>>}
   */
  async runningBroadcastOf(ip) {
    const row = await this.#provider.findOne(AppStateEvents.STORE, { ip: String(ip), type: RUNNING, dedupKey: 'v2' }, { fields: ['envelope', 'data'] });
    const envelope = row?.['envelope'];
    // consensus: running-broadcast-signed
    if (!isPlainObject(envelope) || !row?.['data']) return null;
    return { ...envelope, data: row['data'] };
  }

  /**
   * The moves recorded away from any of `ips` that stand at `now`: each
   * row's ip, broadcastedAt, data.newIP, data.version and its signer, the
   * envelope.pubKey of version 1 or the envelope.from of version 2.
   * @param {readonly string[]} ips
   * @param {Date} now
   * @returns {Promise<StateEventRow[]>}
   */
  async movesFrom(ips, now) {
    AppStateEvents.#checkInstant(now, 'now');
    // consensus: moves-from-standing
    return this.#projectedRows({ ip: { in: [...ips] }, type: MOVED, expireAt: { gt: now } }, MOVE_FIELDS);
  }

  /**
   * The moves recorded to any of `addresses` (as each row names it) that
   * stand at `now`, with movesFrom's fields.
   * @param {readonly string[]} addresses
   * @param {Date} now
   * @returns {Promise<StateEventRow[]>}
   */
  async movesTo(addresses, now) {
    AppStateEvents.#checkInstant(now, 'now');
    // consensus: moves-to-destination
    return this.#projectedRows({ type: MOVED, 'data.newIP': { in: [...addresses] }, expireAt: { gt: now } }, MOVE_FIELDS);
  }

  /**
   * The moves recorded away from an address at one host that stand at `now`:
   * each row's ip.
   * @param {string} host - an IP, matched against addresses in ip:port form
   * @param {Date} now
   * @returns {Promise<StateEventRow[]>}
   */
  async movesAtHost(host, now) {
    AppStateEvents.#checkInstant(now, 'now');
    // consensus: moves-at-host-whole-ip
    return this.#projectedRows({ ip: { startsWith: `${String(host)}:` }, type: MOVED, expireAt: { gt: now } }, ['ip']);
  }

  /**
   * Every move that stands at `now`: each row's ip, broadcastedAt,
   * firstMovedAt and data.newIP.
   * @param {Date} now
   * @returns {Promise<StateEventRow[]>}
   */
  async standingMoves(now) {
    AppStateEvents.#checkInstant(now, 'now');
    // consensus: standing-moves-standing
    return this.#projectedRows({ type: MOVED, expireAt: { gt: now } }, ['ip', 'broadcastedAt', 'firstMovedAt', 'data.newIP']);
  }

  /**
   * The newest broadcast time of the running rows standing at `now` at each of
   * `ips`: `{_id: ip, latest}`.
   * @param {readonly string[]} ips
   * @param {Date} now
   * @returns {Promise<StateEventRow[]>}
   */
  async runningStamps(ips, now) {
    AppStateEvents.#checkInstant(now, 'now');
    return this.#provider.aggregate(AppStateEvents.STORE, [
      { $match: { type: RUNNING, ip: { $in: [...ips] }, expireAt: { $gt: now } } },
      // consensus: running-stamps-newest
      { $group: { _id: '$ip', latest: { $max: '$broadcastedAt' } } },
    ]);
  }

  /**
   * The newest broadcast time of the running rows recorded at each of `ips`,
   * of any age: `{_id: {ip, type}, at}`.
   * @param {readonly string[]} ips
   * @returns {Promise<StateEventRow[]>}
   */
  async runningStampsOfAnyAge(ips) {
    return this.#provider.aggregate(AppStateEvents.STORE, [
      { $match: { type: RUNNING, ip: { $in: [...ips] } } },
      // consensus: running-stamps-any-age-newest
      { $group: { _id: { ip: '$ip', type: '$type' }, at: { $max: '$broadcastedAt' } } },
    ]);
  }

  /**
   * The node-down rows filed at any of `ips`: each row's ip, broadcastedAt
   * and since.
   * @param {readonly string[]} ips
   * @returns {Promise<StateEventRow[]>}
   */
  async nodeDownAt(ips) {
    // consensus: node-down-at-since
    return this.#projectedRows({ type: NODE_DOWN, ip: { in: [...ips] } }, ['ip', 'broadcastedAt', 'since']);
  }

  /**
   * The releases of any of `ips`: each row's ip, data.ip and broadcastedAt.
   * @param {readonly string[]} ips
   * @returns {Promise<StateEventRow[]>}
   */
  async releasesOf(ips) {
    // consensus: release-names-releaser
    return this.#projectedRows({ type: RELEASED, ip: { in: [...ips] } }, ['ip', 'data.ip', 'broadcastedAt']);
  }

  /**
   * Every address a running row standing at `now` is recorded at, once each.
   * @param {Date} now
   * @returns {Promise<string[]>}
   */
  async runningIps(now) {
    AppStateEvents.#checkInstant(now, 'now');
    const grouped = await this.#provider.aggregate(AppStateEvents.STORE, [
      // consensus: running-ips-standing
      { $match: { type: RUNNING, expireAt: { $gt: now } } },
      { $group: { _id: '$ip' } },
    ]);
    return grouped.map(({ _id }) => _id).filter((ip) => ip !== null && ip !== undefined).map(String);
  }

  /**
   * A node's own running announcements: the one recorded at `ip`, and the one
   * at each address a recorded move led from to `ip`, of any age. Each row's
   * broadcastedAt and data.apps.
   * @param {string} ip
   * @returns {Promise<StateEventRow[]>}
   */
  async ownAnnounced(ip) {
    const movedFrom = (await this.#projectedRows({ type: MOVED, 'data.newIP': String(ip) }, ['ip'])).map((move) => move['ip']);
    // consensus: own-announced-moved-from
    return this.#projectedRows({ type: RUNNING, dedupKey: 'v2', ip: { in: [String(ip), ...movedFrom] } }, ['broadcastedAt', 'data.apps']);
  }

  /**
   * Every row recorded at an address, of any type and age: each row's type,
   * dedupKey, broadcastedAt, expireAt, receivedAt, since, data.apps.name and
   * data.appName.
   * @param {string} ip
   * @returns {Promise<StateEventRow[]>}
   */
  async rowsAt(ip) {
    return this.#projectedRows({ ip: String(ip) }, [
      // consensus: rows-at-since
      'type', 'dedupKey', 'broadcastedAt', 'expireAt', 'receivedAt', 'since', 'data.apps.name', 'data.appName',
    ]);
  }

  /**
   * The holders of an app by their own signed word at an instant: each node
   * whose newest version 2 announcement standing then names the app (by name
   * without case), and which made no removal of it standing then and newer than
   * that announcement.
   *
   * A node is its collateral, whichever key it signs under and whichever address
   * it announces from: one key can sign for many nodes. An announcement whose
   * node is not known counts for none; a removal whose node is not known is
   * taken for the node announcing at the address it was made from.
   * @param {string} appName
   * @param {number} atMs - epoch ms
   * @returns {Promise<SignedHolder[]>} one per node
   */
  async signedHolders(appName, atMs) {
    const nameKey = String(appName).toLowerCase();
    const standing = { gt: new Date(atMs) };
    const naming = await this.#projectedRows({
      type: RUNNING, dedupKey: 'v2', appNames: nameKey, expireAt: standing,
    }, ['outpoint']);
    const nodes = [...new Set(naming.map((row) => row['outpoint']).filter(isString))];
    if (nodes.length === 0) return [];
    const [announcements, removals] = await Promise.all([
      this.#projectedRows({
        type: RUNNING, dedupKey: 'v2', outpoint: { in: nodes }, expireAt: standing,
      }, ['ip', 'outpoint', 'broadcastedAt', 'expireAt', 'appNames', 'envelope.pubKey']),
      this.#projectedRows({
        type: REMOVED, removedNames: nameKey, expireAt: standing,
      }, ['ip', 'outpoint', 'broadcastedAt']),
    ]);
    /** @type {Map<string, StateEventRow>} */
    const newest = new Map();
    for (const event of announcements) {
      const node = String(event['outpoint']);
      const held = newest.get(node);
      if (!held || AppStateEvents.#later(event['broadcastedAt'], held['broadcastedAt'])) newest.set(node, event);
    }
    // By the node that made each removal, or the address of one whose node is not known.
    /** @type {Map<unknown, unknown>} */
    const removedAt = new Map();
    for (const { outpoint, ip, broadcastedAt } of removals) {
      // consensus: signed-holder-removal-of-node
      const by = isString(outpoint) ? outpoint : ip;
      if (!removedAt.has(by) || AppStateEvents.#later(broadcastedAt, removedAt.get(by))) removedAt.set(by, broadcastedAt);
    }
    /** @type {SignedHolder[]} */
    const holders = [];
    newest.forEach((event, collateral) => {
      const names = event['appNames'];
      if (!(Array.isArray(names) && names.includes(nameKey))) return;
      // consensus: signed-holder-removal-newer
      if ([collateral, event['ip']].some((by) => removedAt.has(by) && AppStateEvents.#later(removedAt.get(by), event['broadcastedAt']))) return;
      holders.push({
        collateral,
        key: AppStateEvents.#signingKeyOf(event),
        ip: /** @type {string} */ (event['ip']),
        broadcastedAt: /** @type {Date} */ (event['broadcastedAt']),
        expireAt: /** @type {Date} */ (event['expireAt']),
      });
    });
    return holders;
  }

  /**
   * The node-down rows about a subject, of any age, each whole.
   * @param {string} subject - collateral outpoint
   * @returns {Promise<StateEventRow[]>}
   */
  async nodeDownRows(subject) {
    // consensus: node-down-rows-type
    return this.#provider.find(AppStateEvents.STORE, { type: NODE_DOWN, subject: String(subject) });
  }

  /**
   * An outpoint's newest announcement (running or alive), whole: of any time,
   * or broadcast at or after `since`; null when there is none.
   * @param {string} outpoint
   * @param {?Date} [since]
   * @returns {Promise<?StateEventRow>}
   */
  async latestAnnouncement(outpoint, since = null) {
    if (since !== null) AppStateEvents.#checkInstant(since, 'since');
    return this.#provider.findOne(AppStateEvents.STORE, {
      type: { in: [RUNNING, ALIVE] },
      outpoint: String(outpoint),
      ...(since === null ? {} : { broadcastedAt: { gte: since } }),
    // consensus: latest-announcement-newest
    }, { sort: { broadcastedAt: -1 } });
  }

  /**
   * The grant record of one app role and world, whole, or null.
   * @param {string} identity
   * @param {string} role
   * @param {GrantWorld} world
   * @returns {Promise<?StateEventRow>}
   */
  async masterlease(identity, role, world) {
    return this.#provider.findOne(AppStateEvents.STORE, { type: MASTERLEASE, dedupKey: AppStateEvents.masterleaseKey(identity, role, world) });
  }

  /**
   * Every grant record, of any app, whose role starts with a prefix and which
   * names a grantee, whole.
   * @param {string} rolePrefix
   * @param {string} grantee - collateral outpoint
   * @returns {Promise<StateEventRow[]>}
   */
  async masterleasesByGrantee(rolePrefix, grantee) {
    // The role follows the first `/` of the row key; an identity holds none.
    const rolePrefixed = new RegExp(`^${MASTERLEASE}:[^/]+/${String(rolePrefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    const rows = await this.#provider.find(AppStateEvents.STORE, {
      type: MASTERLEASE, dedupKey: { startsWith: `${MASTERLEASE}:` }, 'data.grantee': String(grantee),
    });
    // consensus: grantee-role-after-identity
    return rows.filter((row) => typeof row['dedupKey'] === 'string' && rolePrefixed.test(row['dedupKey']));
  }

  /**
   * Every grant record of one app whose role starts with a prefix, whole.
   * @param {string} identity
   * @param {string} rolePrefix
   * @returns {Promise<StateEventRow[]>}
   */
  async masterleasesByRolePrefix(identity, rolePrefix) {
    return this.#provider.find(AppStateEvents.STORE, {
      // consensus: role-prefix-of-identity
      type: MASTERLEASE, dedupKey: { startsWith: `${MASTERLEASE}:${identity}/${rolePrefix}` },
    });
  }

  /**
   * Every owner generation record of one app role whose signer is verified, whole.
   * @param {string} identity
   * @param {string} role
   * @returns {Promise<StateEventRow[]>}
   */
  async grantGenerations(identity, role) {
    // consensus: generation-records-of-role
    const rows = await this.#provider.find(AppStateEvents.STORE, { type: GRANT_GENERATION, identity: String(identity), role: String(role) });
    // consensus: generation-read-verified
    return rows.filter((row) => row['signer'] !== null);
  }

  /**
   * Every generation record of one app, of any role, held unverified, whole.
   * @param {string} identity
   * @returns {Promise<StateEventRow[]>}
   */
  async unverifiedGenerations(identity) {
    return this.#provider.find(AppStateEvents.STORE, {
      // consensus: generation-unverified-of-app
      type: GRANT_GENERATION, dedupKey: { startsWith: `${GRANT_GENERATION}:${identity}/` }, signer: null,
    });
  }

  /**
   * The rows a running sync answer serves, oldest first, each without its
   * expiry: every type but the claims and install errors (which have answers
   * of their own), broadcast or created after `after`, and the grant records,
   * generation records, node-down certificates and alive records whatever
   * their age. A generation record held unverified is not served.
   * @param {Date} after
   * @returns {AsyncIterable<StateEventRow>}
   */
  async* runningSyncSince(after) {
    AppStateEvents.#checkInstant(after, 'after');
    const rows = this.#provider.stream(AppStateEvents.STORE, {
      // consensus: state-sync-no-claims
      type: { ne: INSTALLING },
      or: [
        { type: { in: [...SERVED_WHATEVER_THEIR_AGE] } },
        { type: { ne: INSTALL_ERROR }, or: [{ broadcastedAt: { gt: after } }, { createdAt: { gt: after } }] },
      ],
    }, { sort: { broadcastedAt: 1 } });
    // consensus: state-sync-without-expiry
    for await (const { expireAt, ...served } of rows) {
      // consensus: state-sync-verified-generations
      if (served['type'] === GRANT_GENERATION && served['signer'] === null) continue;
      yield served;
    }
  }

  /**
   * @param {readonly MergeOrderField[]} order
   * @param {MergeWrite} write
   * @returns {Promise<boolean>}
   */
  async #mergeOne(order, write) {
    const [newer] = await this.#provider.mergeNewer(AppStateEvents.STORE, order, [write]);
    return newer === true;
  }

  /**
   * @param {StorageQuery} query
   * @param {readonly string[]} paths
   * @returns {Promise<StateEventRow[]>}
   */
  async #projectedRows(query, paths) {
    const rows = await this.#provider.find(AppStateEvents.STORE, query, { fields: rootsOf(paths) });
    return rows.map((row) => projected(row, paths));
  }

  /**
   * The row key of an owner generation record.
   * @param {string} identity
   * @param {string} role
   * @param {string} hash
   * @returns {string}
   */
  static #generationKey(identity, role, hash) {
    return `${GRANT_GENERATION}:${identity}/${role}/${hash}`;
  }

  /** @returns {number} */
  #nodeRecordLifetimeMs() {
    const lifetime = this.#timing.nodeRecordLifetimeMs;
    if (lifetime === null) throw new Error('AppStateEvents: node records need nodeRecordLifetimeMs');
    return lifetime;
  }

  /**
   * The public key a version 1 row was signed with, or null.
   * @param {StateEventRow} row
   * @returns {?string}
   */
  static #signingKeyOf(row) {
    const envelope = row['envelope'];
    const key = isPlainObject(envelope) ? envelope['pubKey'] : undefined;
    return key ? String(key) : null;
  }

  /**
   * Whether a stored instant is after another, as JavaScript's `>` orders them.
   * @param {unknown} a
   * @param {unknown} b
   * @returns {boolean}
   */
  static #later(a, b) {
    return /** @type {number} */ (a) > /** @type {number} */ (b);
  }

  /**
   * The names a removal message removes: version 2's list, or version 1's one
   * name; null for one naming none.
   * @param {Record<string, unknown>} message
   * @returns {?string[]}
   */
  static #removedNames(message) {
    if (message['version'] === 2) {
      const apps = message['apps'];
      return Array.isArray(apps) && apps.length > 0 && apps.every(isNamed) ? apps : null;
    }
    return isNamed(message['appName']) ? [message['appName']] : null;
  }

  /**
   * @param {unknown} value
   * @param {string} what
   */
  static #checkInstant(value, what) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error(`AppStateEvents: ${what} is a Date`);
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
    const served = stored.map(({ expireAt, ...row }) => (withExpiry ? { ...row, expireAt } : row));
    return this.#read(served, SERVED_CHECKS).map(({ envelope, ...row }) => ({ ...envelopeOf(envelope), ...row }));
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
    const { data } = broadcast;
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
        envelope: envelopeOf(broadcast),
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
    const data = broadcast?.data;
    if (!isSignedEnvelope(broadcast) || !isAnnouncedObject(data)) {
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

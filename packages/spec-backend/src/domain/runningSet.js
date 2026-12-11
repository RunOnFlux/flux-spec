/**
 * The running set: which app replicas run where, derived from the app state
 * events (announcements, removals, node-down certificates) as MongoDB
 * aggregation stages. AppStateEvents runs them through StorageProvider.aggregate.
 *
 * Rules:
 * - A node's announcement (`apprunning`) is the complete list of what it runs;
 *   there is one per address. Its rows stand at `translate.get(data.ip) ?? data.ip`.
 * - A node-down certificate (`nodedown`) is judged at the address it names,
 *   against the rows that stand there: the newest certificate there removes every
 *   announcement older than itself once `since` (else its broadcastedAt) plus the
 *   node-down grace has passed.
 * - A removal (`appremoved`; version 1 names one app in `data.appName`, version 2
 *   a list in `data.apps`) at an address applies to a row of an app it names,
 *   by exact name, when the row stands at that address or was announced there.
 *   The newest removal at either address decides: newer than the announcement,
 *   the row goes.
 * - A read for one app matches names without case, through the lowercased
 *   `appNames` (announcements) and `removedNames` (removals) every stored event
 *   carries.
 * - `excludeHashes`: specs of another app of the same name; their rows are dropped.
 * - The address rules (AddressRules) are decided by the node before the read and
 *   applied to the events read.
 *
 * Stored events are well formed: every event has a string `ip` and a Date
 * `broadcastedAt`, and an announcement's `data.apps` is an array.
 *
 * Requires MongoDB 7.2 or later ($getField with a computed field name).
 */

/** @import { AggregationStage } from '../provider/types.js' */
/** @import { RunningSetRules } from './types.js' */

/**
 * The address rules as the stages read them: `before` a Date.
 * @typedef {Object} ResolvedRules
 * @property {string[]} supersededIps
 * @property {Map<string, string>} translate
 * @property {string[]} offListIps
 * @property {Array<{keys: string[], before: Date}>} offListReturned
 */

const escapeRegex = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Separates the address a removal was made at from the app it names in a removal
// key. No socket address contains it.
const SEP = '|';

/**
 * The instant an off-list address returned, as the Date `broadcastedAt` is
 * compared with: epoch milliseconds or a Date.
 * @param {number|Date} before
 * @returns {Date}
 */
export function returnInstant(before) {
  const instant = new Date(before instanceof Date ? before.getTime() : before);
  if (Number.isNaN(instant.getTime())) throw new Error(`running set: offListReturned.before is not an instant: ${String(before)}`);
  return instant;
}

/**
 * @param {RunningSetRules} rules
 * @returns {ResolvedRules}
 */
export function resolveRules(rules) {
  const {
    supersededIps = [], translate = new Map(), offListIps = [], offListReturned = [],
  } = rules ?? {};
  if (!(translate instanceof Map)) throw new Error('running set: translate is a Map of the address rows stand at, by the address announced at');
  return {
    supersededIps: [...supersededIps],
    translate,
    offListIps: [...offListIps],
    offListReturned: offListReturned.map(({ keys, before }) => ({
      keys: [...keys],
      // consensus: running-set-off-list-return-as-date
      before: returnInstant(before),
    })),
  };
}

/**
 * The address the rows announced at `address` stand at: one keyed lookup in the
 * translate map.
 * @param {string} address - an expression naming an address
 * @param {Map<string, string>} translate
 * @returns {unknown}
 */
function standingAt(address, translate) {
  if (!translate.size) return address;
  return { $ifNull: [{ $getField: { field: address, input: { $literal: Object.fromEntries(translate) } } }, address] };
}

/**
 * The stages every running-set read shares: one document per running replica,
 * `{sd, ann}`, where `ann` is the announcement with `ann.apps` the replica's
 * entry, `ann.ip` the address it stands at, and `sd` the newest node-down
 * certificate there (absent when none).
 *
 * @param {Object} read
 * @param {Date} read.now
 * @param {?string} read.appname - only this app's rows, by name without case
 * @param {readonly string[]} read.excludeHashes
 * @param {?(string|string[])} read.ip - only events at this address (or these)
 * @param {?string} read.host - only events at this host, at any port
 * @param {ResolvedRules} read.rules
 * @param {number} nodeDownGraceMs
 * @returns {AggregationStage[]}
 */
export function runningSetStages({
  now, appname, excludeHashes, ip, host, rules,
}, nodeDownGraceMs) {
  const {
    supersededIps, translate, offListIps, offListReturned,
  } = rules;
  const lowered = appname ? appname.toLowerCase() : null;
  const nameMatch = appname ? new RegExp(`^${escapeRegex(appname)}$`, 'i') : null;

  const live = { $gt: now };
  /** @type {Record<string, unknown>} */
  const match = {
    $or: lowered
      ? [
        { type: 'apprunning', appNames: lowered, expireAt: live },
        { type: 'appremoved', removedNames: lowered, expireAt: live },
        { type: 'nodedown' },
      ]
      : [
        { type: { $in: ['apprunning', 'appremoved'] }, expireAt: live },
        { type: 'nodedown' },
      ],
  };
  if (ip) match['ip'] = Array.isArray(ip) ? { $in: ip } : ip;
  // Every node on one machine: the address itself, or it followed by a port, as
  // an index range (':' sorts directly before ';').
  const hostClause = host ? { $or: [{ ip: host }, { ip: { $gte: `${host}:`, $lt: `${host};` } }] } : null;
  /** @type {Record<string, unknown>[]} */
  const clauses = hostClause ? [match, hostClause] : [match];
  // A read for one app takes the address rules as $expr, so the planner keys the
  // read on the app's names; every other read takes them as query operators.
  if (lowered) {
    if (supersededIps.length) {
      clauses.push({ $expr: { $not: [{ $and: [{ $eq: ['$type', 'apprunning'] }, { $in: ['$ip', supersededIps] }] }] } });
    }
    if (offListIps.length) clauses.push({ $expr: { $not: [{ $in: ['$ip', offListIps] }] } });
    if (offListReturned.length) {
      clauses.push({
        $expr: {
          $not: [{
            $or: offListReturned.map(({ keys, before }) => ({ $and: [{ $in: ['$ip', keys] }, { $lt: ['$broadcastedAt', before] }] })),
          }],
        },
      });
    }
  } else {
    if (supersededIps.length) clauses.push({ $nor: [{ type: 'apprunning', ip: { $in: supersededIps } }] });
    if (offListIps.length) clauses.push({ ip: { $nin: offListIps } });
    if (offListReturned.length) {
      clauses.push({ $nor: offListReturned.map(({ keys, before }) => ({ ip: { $in: keys }, broadcastedAt: { $lt: before } })) });
    }
  }

  const isAnnouncement = { $and: [{ $eq: ['$type', 'apprunning'] }, { $isArray: '$data.apps' }] };
  const isRemoval = { $eq: ['$type', 'appremoved'] };
  const isNodeDown = { $eq: ['$type', 'nodedown'] };
  const rowsStand = standingAt('$data.ip', translate);
  const announcement = {
    ip: rowsStand,
    announcedAt: '$data.ip',
    outpoint: '$outpoint',
    broadcastedAt: '$broadcastedAt',
    apps: '$data.apps',
    osUptime: '$data.osUptime',
    staticIp: '$data.staticIp',
    runningSince: '$data.runningSince',
    meshAnchor: '$data.meshAnchor',
  };
  const removalNames = { $ifNull: ['$data.apps', ['$data.appName']] };
  const certificate = { at: '$broadcastedAt', since: { $ifNull: ['$since', '$broadcastedAt'] } };
  const removalStands = standingAt('$ip', translate);
  // A removal speaks for the rows standing at its address (scope ''), and for
  // those announced there that a move carried elsewhere (scope: its address).
  const removalKeys = translate.size
    ? {
      $cond: [
        { $eq: [removalStands, '$ip'] },
        [{ k: '$ip', s: '' }],
        // consensus: running-set-removal-reaches-carried-rows
        [{ k: '$ip', s: '' }, { k: removalStands, s: '$ip' }],
      ],
    }
    : [{ k: '$ip', s: '' }];

  const hasCertificate = { $eq: [{ $type: '$sd' }, 'object'] };
  /** @param {string} scope */
  const removalAt = (scope) => ({
    $getField: { field: { $concat: [scope, SEP, '$ann.apps.name'] }, input: '$removed' },
  });

  return [
    { $match: clauses.length === 1 ? match : { $and: clauses } },
    {
      $project: {
        _id: 0,
        t: '$type',
        keys: {
          $switch: {
            branches: [
              // consensus: running-set-announcement-stands-where-carried
              { case: isAnnouncement, then: [{ k: rowsStand }] },
              { case: isRemoval, then: removalKeys },
              { case: isNodeDown, then: [{ k: '$ip' }] },
            ],
            default: [],
          },
        },
        a: { $cond: [isAnnouncement, announcement, '$$REMOVE'] },
        at: '$broadcastedAt',
        names: { $cond: [isRemoval, removalNames, '$$REMOVE'] },
        d: { $cond: [isNodeDown, certificate, '$$REMOVE'] },
      },
    },
    { $unwind: '$keys' },
    {
      $group: {
        _id: '$keys.k',
        ann: { $push: '$a' },
        rm: { $push: { $cond: [{ $eq: ['$t', 'appremoved'] }, { s: '$keys.s', at: '$at', n: '$names' }, '$$REMOVE'] } },
        // consensus: running-set-newest-certificate
        sd: { $top: { sortBy: { 'd.at': -1 }, output: '$d' } },
      },
    },
    { $match: { 'ann.0': { $exists: true } } },
    {
      $project: {
        _id: 0,
        sd: 1,
        // removal key (scope|name) -> its newest removal; $arrayToObject keeps the
        // last of a repeated key, so the pairs go in ascending time.
        removed: {
          $arrayToObject: {
            $sortArray: {
              input: {
                $reduce: {
                  input: '$rm',
                  initialValue: [],
                  in: {
                    $concatArrays: ['$$value', {
                      $map: {
                        input: {
                          $filter: {
                            input: { $cond: [{ $isArray: '$$this.n' }, '$$this.n', ['$$this.n']] },
                            as: 'n',
                            cond: { $eq: [{ $type: '$$n' }, 'string'] },
                          },
                        },
                        as: 'n',
                        in: { k: { $concat: ['$$this.s', SEP, '$$n'] }, v: '$$this.at' },
                      },
                    }],
                  },
                },
              },
              // consensus: running-set-newest-removal
              sortBy: { v: 1 },
            },
          },
        },
        ann: {
          $filter: {
            input: '$ann',
            as: 'a',
            cond: {
              $or: [
                { $not: [hasCertificate] },
                // consensus: running-set-certificate-instant
                { $gte: ['$$a.broadcastedAt', '$sd.at'] },
                // consensus: running-set-node-down-grace
                { $gt: [{ $add: ['$sd.since', nodeDownGraceMs] }, now] },
              ],
            },
          },
        },
      },
    },
    { $unwind: '$ann' },
    { $unwind: '$ann.apps' },
    // consensus: running-set-name-filter
    ...(nameMatch ? [{ $match: { 'ann.apps.name': nameMatch } }] : []),
    // consensus: running-set-exclude-hashes
    ...(excludeHashes.length ? [{ $match: { 'ann.apps.hash': { $nin: [...excludeHashes] } } }] : []),
    {
      $match: {
        $expr: {
          $gt: ['$ann.broadcastedAt', {
            $cond: [
              { $and: [{ $eq: [{ $type: '$ann.apps.name' }, 'string'] }, { $eq: [{ $type: '$ann.announcedAt' }, 'string'] }] },
              // consensus: running-set-removal-where-announced
              { $max: [removalAt(''), removalAt('$ann.announcedAt'), new Date(0)] },
              new Date(0),
            ],
          }],
        },
      },
    },
  ];
}

/**
 * One row per running replica (RunningRow), after runningSetStages.
 * @param {{runningExpiryMs: number, nodeDownGraceMs: number}} timing
 * @returns {AggregationStage[]}
 */
export function runningRowStages({ runningExpiryMs, nodeDownGraceMs }) {
  return [
    {
      $project: {
        _id: 0,
        name: '$ann.apps.name',
        hash: '$ann.apps.hash',
        ip: '$ann.ip',
        outpoint: { $ifNull: ['$ann.outpoint', null] },
        broadcastedAt: '$ann.broadcastedAt',
        runningSince: { $ifNull: ['$ann.apps.runningSince', '$ann.runningSince'] },
        osUptime: '$ann.osUptime',
        staticIp: '$ann.staticIp',
        state: { $cond: [{ $in: ['$ann.apps.state', ['draining', 'stopping']] }, '$ann.apps.state', 'active'] },
        replica: { $ifNull: ['$ann.apps.replica', null] },
        meshCa: { $ifNull: ['$ann.apps.meshCa', null] },
        meshVoucher: { $ifNull: ['$ann.apps.meshVoucher', null] },
        meshPort: { $ifNull: ['$ann.apps.meshPort', null] },
        meshMtu: { $ifNull: ['$ann.apps.meshMtu', null] },
        meshAnchor: { $ifNull: ['$ann.meshAnchor', null] },
        // An announcement is good for the running expiry; a certificate newer than
        // it holds its rows only until the grace runs from the drop.
        expireAt: {
          $cond: [
            // consensus: running-set-expiry-follows-newer-certificate
            { $and: [{ $eq: [{ $type: '$sd' }, 'object'] }, { $gt: ['$sd.at', '$ann.broadcastedAt'] }] },
            { $add: ['$sd.since', nodeDownGraceMs] },
            { $add: ['$ann.broadcastedAt', runningExpiryMs] },
          ],
        },
      },
    },
  ];
}

/**
 * One `{_id: name, count}` per app name as announced, after runningSetStages.
 * @type {readonly AggregationStage[]}
 */
export const RUNNING_COUNT_STAGES = Object.freeze([
  { $group: { _id: '$ann.apps.name', count: { $sum: 1 } } },
]);

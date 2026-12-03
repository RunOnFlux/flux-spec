// The types placement's public API hands out, declared here so a package entry
// re-exports them whole and a consumer can name them.

/**
 * One geographic rule: a continent, narrowed to a country, narrowed to a region.
 * @typedef {Object} GeoEntry
 * @property {'EU'|'NA'|'SA'|'AS'|'AF'|'OC'|'AN'} continent
 * @property {string} [country] - ISO 3166-1 alpha-2
 * @property {string} [region] - ISO 3166-2, its country's code first
 */

/**
 * The assignment's canonical form: node identity → the replica names it runs.
 * @typedef {Object} AssignmentData
 * @property {Record<string, string[]>} targetIps - ip (or ip:port) → [replicaNames]
 * @property {Record<string, string[]>} targetOutpoints - txid:vout → [replicaNames]
 */

/**
 * Where a node is, as far as is known: a region or country it cannot be
 * proven to be in is absent.
 * @typedef {{continent: string, country?: string, region?: string}} GeoLocation
 */

/**
 * The placement's canonical form: every field present.
 * @typedef {Object} PlacementData
 * @property {boolean} staticIp
 * @property {boolean} dataCenter
 * @property {GeoEntry[]|null} geoAllow - null for no allow list; empty allows nowhere
 * @property {GeoEntry[]|null} geoDeny - null for no deny list
 * @property {string[]} targetIps - ip (or ip:port) identities
 * @property {string[]} targetOutpoints - txid:vout identities
 * @property {string[]} targetOperators - operator pubkeys (candidate only)
 * @property {PlacementMode} mode
 */

/**
 * The placement's canonical form as an instance gives it: its arrays frozen.
 * @typedef {Object} FrozenPlacementData
 * @property {boolean} staticIp
 * @property {boolean} dataCenter
 * @property {readonly GeoEntry[]|null} geoAllow
 * @property {readonly GeoEntry[]|null} geoDeny
 * @property {readonly string[]} targetIps
 * @property {readonly string[]} targetOutpoints
 * @property {readonly string[]} targetOperators
 * @property {PlacementMode} mode
 */

/**
 * The identities a node is known by; each absent when unknown.
 * @typedef {Object} NodeIdentity
 * @property {string} [ip] - Node IP or socket address
 * @property {string} [outpoint] - Collateral outpoint (txid:vout)
 * @property {string} [operator] - Operator public key
 */

/** @typedef {'none'|'candidate'|'pinned'} PlacementMode */

export {};

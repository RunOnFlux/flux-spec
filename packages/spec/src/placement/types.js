// The types placement's public API hands out, declared here so a package entry
// re-exports them whole and a consumer can name them.

/** @import { GeoEntry } from '../v9Types.js' */

/**
 * Where a node is, as far as is known: a region or country it cannot be
 * proven to be in is absent.
 * @typedef {{continent: string, country?: string|undefined, region?: string|undefined}} GeoLocation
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
 * @property {string|undefined} [ip] - Node IP or socket address
 * @property {string|undefined} [outpoint] - Collateral outpoint (txid:vout)
 * @property {string|undefined} [operator] - Operator public key
 */

/** @typedef {'none'|'candidate'|'pinned'} PlacementMode */

export {};

// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A mount a legacy mount string declares on the component's own volume.
 * @typedef {{source: string, destination: string, type?: 'file'}} LegacyMount
 */

/**
 * A mount a legacy mount string declares on a lower-index sibling's volume.
 * @typedef {{sourceComponent: string, source: string, destination: string, type?: 'file'}} LegacyCrossMount
 */

/**
 * A legacy mount string as v9's persistentStorage states it.
 * @typedef {Object} ParsedPersistentStorage
 * @property {number} sizeGb - the component's `hdd`
 * @property {number} rootFsGb
 * @property {Record<string, LegacyMount>} mounts - by destination
 * @property {Record<string, LegacyCrossMount>} crossComponentMounts - by destination
 * @property {{mode: import('@runonflux/flux-spec').SyncModeName, exclude: string[]}|null} sync - null when
 *   the string declares no sync mode
 */

/**
 * What parseContainerData answers.
 * @typedef {{persistentStorage: ParsedPersistentStorage, warnings: string[]}} ParsedContainerData
 */

/**
 * What convertGeolocation answers: v9's allow and deny lists, null when unconstrained,
 * and every entry it dropped that the owner has to restate.
 * @typedef {Object} GeolocationConversion
 * @property {import('@runonflux/flux-spec').GeoEntry[]|null} geoAllow - empty when no location satisfies it
 * @property {import('@runonflux/flux-spec').GeoEntry[]|null} geoDeny
 * @property {string[]} warnings
 * @property {import('@runonflux/flux-spec').UnresolvedRegion[]} unresolved
 */

export {};

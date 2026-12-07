// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/** @import { CrossComponentMountData, MountData } from '../v9Types.js' */

/**
 * The fields every component version stores; what each version stores besides
 * is its own record.
 * @typedef {Object} AppComponentBaseFields
 * @property {string} name
 * @property {string|null} description
 * @property {string} image - the image reference
 * @property {string|null} imageAuth - credentials for a private registry; empty or null when none
 * @property {number} cpu - cores
 * @property {number} memory - MB
 * @property {string[]} cmd
 * @property {string[]} entrypoint
 */

/**
 * What an AppComponentV9 stores: the scalar fields of its canonical form. Its
 * parts (ports, storage, lifecycle, dependencies, load balancing, replica
 * overrides) it builds into objects of their own.
 * @typedef {Object} AppComponentV9Fields
 * @property {string} name
 * @property {string|null} renamedFrom
 * @property {string|null} description
 * @property {string} image
 * @property {string|null} imageAuth
 * @property {number} cpu
 * @property {number} memory
 * @property {number} swapGb
 * @property {number} rootFsGb
 * @property {Record<string, string>} env
 * @property {Record<string, string>} secretEnvironment
 * @property {string[]} cmd
 * @property {string[]} entrypoint
 * @property {boolean} init
 * @property {boolean} autoUpdate
 * @property {'always'|'onFailure'|'never'} restartPolicy
 */

/**
 * The persistentStorage object as the constructor takes it: the canonical
 * form, an absent map read as empty and an absent sync as none.
 * @typedef {Object} PersistentStorageInit
 * @property {number} sizeGb
 * @property {Record<string, MountData>|undefined} [mounts]
 * @property {Record<string, CrossComponentMountData>|undefined} [crossComponentMounts]
 * @property {{mode: import('../types.js').SyncModeName, exclude: string[]}|null|undefined} [sync]
 */

/**
 * How a container is told its content slot changed: restarted, or sent a signal.
 * @typedef {{action: 'restart'|'signal', signal?: 'SIGHUP'|'SIGUSR1'|'SIGUSR2'}} MountOnUpdate
 */

/** @typedef {'started'|'healthy'|'completed'} DependencyCondition */

/** @typedef {'interval'|'timeout'|'retries'|'startPeriod'} ProbeTiming */

/** @typedef {'tcp'|'udp'} PortProtocol */

export {};

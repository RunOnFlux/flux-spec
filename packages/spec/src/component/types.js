// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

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
 * A v9 component's canonical form: every field present, null where unset.
 * @typedef {Object} AppComponentV9Data
 * @property {string} name
 * @property {string|null} renamedFrom
 * @property {string|null} description
 * @property {string} image
 * @property {string|null} imageAuth - credentials for a private registry
 * @property {number} cpu - cores
 * @property {number} memory - MB
 * @property {number} swapGb
 * @property {number} rootFsGb
 * @property {import('./types.js').PersistentStorageData} persistentStorage
 * @property {Record<string, import('./types.js').PortData>} ports - by name
 * @property {Record<string, import('./types.js').MeshPortData>} meshPorts - by name
 * @property {Record<string, import('../lb/types.js').LoadBalancingEntryData>|null} loadBalancing - by port name
 * @property {Record<string, string>} env
 * @property {Record<string, string>} secretEnvironment
 * @property {Record<string, ReplicaOverrideData>} replicaOverrides - by replica name
 * @property {string[]} cmd
 * @property {string[]} entrypoint
 * @property {boolean} init
 * @property {boolean} autoUpdate
 * @property {'always'|'onFailure'|'never'} restartPolicy
 * @property {import('./types.js').ShutdownData|null} shutdown
 * @property {import('./types.js').PreStopHookData|null} preStop
 * @property {LivenessProbeData|null} livenessProbe
 * @property {Record<string, {condition: DependencyCondition}>|null} dependsOn - by sibling name
 */

/**
 * A v9 component's sparse form: name, image, cpu, memory and persistentStorage,
 * and each field off its default.
 * @typedef {Object} AppComponentV9Wire
 * @property {string} name
 * @property {string} image
 * @property {number} cpu
 * @property {number} memory
 * @property {import('./types.js').PersistentStorageWire} [persistentStorage]
 * @property {string|null} [renamedFrom]
 * @property {string|null} [description]
 * @property {string|null} [imageAuth]
 * @property {number} [swapGb]
 * @property {number} [rootFsGb]
 * @property {Record<string, import('./types.js').PortWire>} [ports]
 * @property {Record<string, import('./types.js').MeshPortWire>} [meshPorts]
 * @property {Record<string, import('../lb/types.js').LoadBalancingEntryWire>|null} [loadBalancing]
 * @property {Record<string, string>} [env]
 * @property {Record<string, string>} [secretEnvironment]
 * @property {Record<string, ReplicaOverrideData>} [replicaOverrides]
 * @property {string[]} [cmd]
 * @property {string[]} [entrypoint]
 * @property {boolean} [init]
 * @property {boolean} [autoUpdate]
 * @property {'always'|'onFailure'|'never'} [restartPolicy]
 * @property {import('./types.js').ShutdownData|null} [shutdown]
 * @property {import('./types.js').PreStopHookData|null} [preStop]
 * @property {({cmd: string[]} & Partial<Record<'interval'|'timeout'|'retries'|'startPeriod', number>>)|null} [livenessProbe]
 * @property {Record<string, {condition: DependencyCondition}>|null} [dependsOn]
 */

/**
 * The persistentStorage object's canonical form: every field present.
 * @typedef {Object} PersistentStorageData
 * @property {number} sizeGb - 0 for a stateless component, which has no volume
 * @property {Record<string, MountData>} mounts - by destination
 * @property {Record<string, CrossComponentMountData>} crossComponentMounts - by destination
 * @property {{mode: import('../types.js').SyncModeName, exclude: string[]}|null} sync - null when the component does not sync
 */

/**
 * The persistentStorage object as the constructor takes it: the canonical
 * form, an absent map read as empty and an absent sync as none.
 * @typedef {Object} PersistentStorageInit
 * @property {number} sizeGb
 * @property {Record<string, MountData>} [mounts]
 * @property {Record<string, CrossComponentMountData>} [crossComponentMounts]
 * @property {{mode: import('../types.js').SyncModeName, exclude: string[]}|null} [sync]
 */

/**
 * The persistentStorage object's sparse form: an absent field takes its default.
 * @typedef {Object} PersistentStorageWire
 * @property {number} [sizeGb]
 * @property {Record<string, Record<string, unknown>>} [mounts] - by destination, each mount sparse
 * @property {Record<string, CrossComponentMountData>} [crossComponentMounts]
 * @property {{mode: import('../types.js').SyncModeName, exclude?: string[]}|null} [sync]
 */

/**
 * A probe's canonical form: the command and every timing, in seconds or counts.
 * @typedef {{cmd: string[]} & Record<ProbeTiming, number>} LivenessProbeData
 */

/**
 * How a container is told its content slot changed: restarted, or sent a signal.
 * @typedef {{action: 'restart'|'signal', signal?: 'SIGHUP'|'SIGUSR1'|'SIGUSR2'}} MountOnUpdate
 */

/**
 * A mount's canonical form: every field present, null where unset.
 * @typedef {Object} MountData
 * @property {string} source - a path on the component's volume
 * @property {string} destination - an absolute path in the container
 * @property {'directory'|'file'} type
 * @property {{hash: string}|null} contentRef
 * @property {string|null} contentSlot
 * @property {MountOnUpdate|null} onUpdate
 * @property {boolean} atomic
 * @property {boolean} readOnly
 * @property {number|null} uid
 * @property {number|null} gid
 * @property {string|null} mode - octal permission digits
 */

/**
 * A mount's sparse form: source and destination, and each field off its default.
 * @typedef {Pick<MountData, 'source'|'destination'> & Partial<MountData>} MountWire
 */

/**
 * A replica's overrides: the host port of a named port, and environment values.
 * @typedef {{ports?: Record<string, {hostPort: number}>, env?: Record<string, string>}} ReplicaOverrideData
 */

/** @typedef {'started'|'healthy'|'completed'} DependencyCondition */

/** @typedef {{gracefulTimeout: number}} ShutdownData */

/** @typedef {{type: 'exec', cmd: string[], timeout: number}} PreStopHookData */

/** @typedef {'interval'|'timeout'|'retries'|'startPeriod'} ProbeTiming */

/** @typedef {{sourceComponent: string, source: string, destination: string}} CrossComponentMountData */

/** @typedef {'tcp'|'udp'} PortProtocol */

/** @typedef {{containerPort: number, hostPort: number, protocol: PortProtocol}} PortData */

/** @typedef {{containerPort: number, hostPort: number, protocol?: PortProtocol}} PortWire */

/** @typedef {{containerPort: number, protocol: PortProtocol}} MeshPortData */

/** @typedef {{containerPort: number, protocol?: PortProtocol}} MeshPortWire */

export {};

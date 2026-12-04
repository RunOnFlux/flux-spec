// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A legacy container's tier fields: per-tier cpu, ram and hdd, stated only by a
 * tiered container.
 * @typedef {Object} LegacyTiers
 * @property {number} [cpubasic]
 * @property {number} [cpusuper]
 * @property {number} [cpubamf]
 * @property {number} [rambasic]
 * @property {number} [ramsuper]
 * @property {number} [rambamf]
 * @property {number} [hddbasic]
 * @property {number} [hddsuper]
 * @property {number} [hddbamf]
 */

/**
 * The fields every v4-v8 compose component states, in the formatter's order.
 * @typedef {Object} ComposeComponentFields
 * @property {string} name
 * @property {string} description
 * @property {string} repotag - the image reference
 * @property {Array<number|string>} ports - host ports
 * @property {string[]} domains - one per host port: comma-separated custom domains, or empty
 * @property {string[]} environmentParameters - `KEY=value` entries
 * @property {string[]} commands
 * @property {Array<number|string>} containerPorts - one per host port
 * @property {string} containerData - the mount string
 * @property {number} cpu - cores
 * @property {number} ram - MB
 * @property {number} hdd - GB
 */

/**
 * A v4-v6 compose component's canonical form: the tier fields follow `tiered`
 * only when it is true.
 * @typedef {ComposeComponentFields & {tiered: boolean} & LegacyTiers} ComposeComponentV4
 */

/**
 * A v7 compose component's canonical form: v4's, then the registry credential and
 * the secrets, each encrypted to the app's selected nodes.
 * @typedef {ComposeComponentV4 & {repoauth: string, secrets: string}} ComposeComponentV7
 */

/**
 * A v8 compose component's canonical form: no tiers and no secrets.
 * @typedef {ComposeComponentFields & {repoauth: string}} ComposeComponentV8
 */

/**
 * The v4-v8 component fields a stored element may leave out or state as null:
 * either takes the field's default, `''` or `[]`.
 * @typedef {Object} ComposeComponentDefaultedFields
 * @property {string|null} [description]
 * @property {Array<number|string>|null} [ports] - host ports
 * @property {string[]|null} [domains] - one per host port
 * @property {string[]|null} [environmentParameters] - `KEY=value` entries
 * @property {string[]|null} [commands]
 * @property {Array<number|string>|null} [containerPorts] - one per host port
 * @property {string|null} [containerData] - the mount string
 */

/**
 * A v4-v6 compose element as stored. `tiered` absent or null is false; a tier
 * field is kept as written.
 * @typedef {Pick<ComposeComponentFields, 'name'|'repotag'|'cpu'|'ram'|'hdd'> & ComposeComponentDefaultedFields
 *   & {tiered?: boolean|null} & LegacyTiers} ComposeComponentV4Stored
 */

/**
 * A v7 compose element as stored: v4's, and the registry credential and the
 * secrets, each `''` when absent or null.
 * @typedef {ComposeComponentV4Stored & {repoauth?: string|null, secrets?: string|null}} ComposeComponentV7Stored
 */

/**
 * A v8 compose element as stored: the registry credential is `''` when absent or null.
 * @typedef {Pick<ComposeComponentFields, 'name'|'repotag'|'cpu'|'ram'|'hdd'> & ComposeComponentDefaultedFields
 *   & {repoauth?: string|null}} ComposeComponentV8Stored
 */

/**
 * The container fields of a v1-v3 flat spec. v1 states one port as `port` and
 * `containerPort`; v2 and v3 state `ports` and `containerPorts` lists, and
 * `domains`. The environment is `enviromentParameters`, the field's v1-v3 spelling.
 * A field stated as null is absent; a tier field is kept as written.
 * @typedef {LegacyTiers & {
 *   description?: string, repotag: string, enviromentParameters?: string[]|null, commands?: string[]|null,
 *   containerData: string, cpu: number, ram: number, hdd: number, tiered?: boolean|null,
 *   port?: number|string|null, containerPort?: number|string|null, ports?: Array<number|string>|null,
 *   containerPorts?: Array<number|string>|null, domains?: string[]|null}} FlatContainerFields
 */

/**
 * What a legacy component needs to know of its compose: the names of every
 * component, in order, so a cross-component mount's index resolves to a name.
 * @typedef {{composeNames: string[]}} ComposeContext
 */

/**
 * The bounds the network holds a v1-v3 container to.
 * @typedef {Object} FlatContainerLimits
 * @property {number} repotagMaxLength
 * @property {number} containerDataMinLength
 * @property {number} containerDataMaxLength
 * @property {number} environmentMaxCount
 * @property {number} environmentEntryMaxLength
 * @property {number} commandsMaxCount
 * @property {number} commandEntryMaxLength
 */

/**
 * The bounds the network holds a v4-v6 compose component to.
 * @typedef {FlatContainerLimits & {
 *   nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
 *   descriptionMaxLength: number, portsMaxCount: number, domainMaxLength: number}} ComposeComponentLimits
 */

/**
 * The bounds the network holds a v7 compose component to.
 * @typedef {ComposeComponentLimits & {secretsMaxLength: number, repoauthMaxLength: number}} ComposeComponentV7Limits
 */

/**
 * The bounds the network holds a v8 compose component to.
 * @typedef {ComposeComponentLimits & {repoauthMaxLength: number}} ComposeComponentV8Limits
 */

/**
 * The order of a v7 component's two trailing fields: the formatter wrote secrets
 * first before timestamp 1750273721000, and repoauth first since.
 * @typedef {readonly ['repoauth', 'secrets'] | readonly ['secrets', 'repoauth']} ComposeComponentV7TailOrder
 */

export {};

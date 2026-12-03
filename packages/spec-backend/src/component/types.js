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
 * A v4-v6 compose element as stored: what `deserialize` fills when absent may be left out.
 * @typedef {Pick<ComposeComponentV4, 'name'|'repotag'|'cpu'|'ram'|'hdd'> & Partial<ComposeComponentV4>} ComposeComponentV4Stored
 */

/**
 * A v7 compose element as stored: what `deserialize` fills when absent may be left out.
 * @typedef {Pick<ComposeComponentV7, 'name'|'repotag'|'cpu'|'ram'|'hdd'> & Partial<ComposeComponentV7>} ComposeComponentV7Stored
 */

/**
 * A v8 compose element as stored: what `deserialize` fills when absent may be left out.
 * @typedef {Pick<ComposeComponentV8, 'name'|'repotag'|'cpu'|'ram'|'hdd'> & Partial<ComposeComponentV8>} ComposeComponentV8Stored
 */

/**
 * The container fields of a v1-v3 flat spec. v1 states one port as `port` and
 * `containerPort`; v2 and v3 state `ports` and `containerPorts` lists, and
 * `domains`. The environment is `enviromentParameters`, the field's v1-v3 spelling.
 * @typedef {LegacyTiers & {
 *   description?: string, repotag: string, enviromentParameters?: string[], commands?: string[],
 *   containerData?: string, cpu: number, ram: number, hdd: number, tiered?: boolean,
 *   port?: number|string, containerPort?: number|string, ports?: Array<number|string>,
 *   containerPorts?: Array<number|string>, domains?: string[]}} FlatContainerFields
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

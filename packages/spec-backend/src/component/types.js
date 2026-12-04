// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A legacy container's tier fields: per-tier cpu, ram and hdd, stated only by a
 * tiered container. A tiered container that states no value for one carries it
 * as undefined.
 * @typedef {Object} LegacyTiers
 * @property {number|undefined} [cpubasic]
 * @property {number|undefined} [cpusuper]
 * @property {number|undefined} [cpubamf]
 * @property {number|undefined} [rambasic]
 * @property {number|undefined} [ramsuper]
 * @property {number|undefined} [rambamf]
 * @property {number|undefined} [hddbasic]
 * @property {number|undefined} [hddsuper]
 * @property {number|undefined} [hddbamf]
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
 * The container fields every v1-v3 flat spec states. The environment is
 * `enviromentParameters`, the field's v1-v3 spelling. A field stated as null is
 * absent; a tier field is kept as written.
 * @typedef {LegacyTiers & {
 *   description?: string, repotag: string, enviromentParameters?: string[]|null, commands?: string[]|null,
 *   containerData: string, cpu: number, ram: number, hdd: number, tiered?: boolean|null}} FlatContainerFields
 */

/**
 * A v1 container's fields: its one port pair.
 * @typedef {FlatContainerFields & {port: number, containerPort: number}} FlatContainerV1Fields
 */

/**
 * A v2 or v3 container's fields: its port lists, and a domain per host port.
 * A port may be a number or the numeric text the network converts.
 * @typedef {FlatContainerFields & {ports?: Array<number|string>|null, containerPorts?: Array<number|string>|null,
 *   domains?: string[]|null}} FlatContainerV2Fields
 */

/**
 * One port a legacy component declares, read from its stored form: the host
 * port, the container port bound to it, and the route the node gives it, with
 * the domain stated beside it; null for a port the node does not route.
 * @typedef {{hostPort: number, containerPort: number, route: ?{domain: string|undefined}}} LegacyPortPair
 */

/**
 * What a legacy component needs to know of its compose: the names of every
 * component, in order, so a cross-component mount's index resolves to a name.
 * @typedef {{composeNames: string[]}} ComposeContext
 */

/**
 * The base fields as a v1-v8 component stores them: its compose element's name,
 * description, image, registry credential, cpu, ram and commands, and no
 * entrypoint or lifecycle hooks, which no legacy version states.
 * @typedef {Object} LegacyComponentBaseFields
 * @property {string} name
 * @property {string} description
 * @property {string} image - the repotag
 * @property {string} imageAuth - the repoauth; empty when none
 * @property {number} cpu - cores
 * @property {number} memory - MB, the ram
 * @property {string[]} cmd - the commands
 * @property {string[]} entrypoint - always empty
 * @property {null} shutdown
 * @property {null} preStop
 * @property {null} livenessProbe
 */

/**
 * A v1-v7 component's tier fields as it stores them: a tier field the document
 * does not state is undefined.
 * @typedef {Object} LegacyTierFields
 * @property {boolean} _tiered
 * @property {number|undefined} _cpubasic
 * @property {number|undefined} _cpusuper
 * @property {number|undefined} _cpubamf
 * @property {number|undefined} _rambasic
 * @property {number|undefined} _ramsuper
 * @property {number|undefined} _rambamf
 * @property {number|undefined} _hddbasic
 * @property {number|undefined} _hddsuper
 * @property {number|undefined} _hddbamf
 */

/**
 * A v4-v8 compose element's fields as its component stores them, each list and
 * string its default when the element leaves it out.
 * @typedef {Object} ComposeComponentRawFields
 * @property {string} _name
 * @property {string} _description
 * @property {string} _repotag
 * @property {Array<number|string>} _ports - host ports
 * @property {string[]} _domains
 * @property {string[]} _environmentParameters
 * @property {string[]} _commands
 * @property {Array<number|string>} _containerPorts
 * @property {string} _containerData
 * @property {number} _cpu
 * @property {number} _ram
 * @property {number} _hdd
 * @property {ComposeContext|null} _composeContext
 */

/**
 * What an AppComponentV4 (and V5 and V6) stores.
 * @typedef {LegacyComponentBaseFields & ComposeComponentRawFields & LegacyTierFields} AppComponentV4Fields
 */

/**
 * What an AppComponentV7 stores: v4's, and the registry credential and the
 * secrets, each empty when absent.
 * @typedef {LegacyComponentBaseFields & ComposeComponentRawFields & LegacyTierFields
 *   & {_repoauth: string, _secrets: string}} AppComponentV7Fields
 */

/**
 * What an AppComponentV8 stores: no tiers and no secrets.
 * @typedef {LegacyComponentBaseFields & ComposeComponentRawFields & {_repoauth: string}} AppComponentV8Fields
 */

/**
 * What every v1-v3 flat container stores.
 * @typedef {LegacyComponentBaseFields & LegacyTierFields & {
 *   _name: string, _description: string, _repotag: string,
 *   _enviromentParameters: string[], _commands: string[], _containerData: string,
 *   _cpu: number, _ram: number, _hdd: number}} AppComponentFlatFields
 */

/**
 * What an AppComponentFlatV1 stores: its one port pair.
 * @typedef {AppComponentFlatFields & {_port: number, _containerPort: number}} AppComponentFlatV1Fields
 */

/**
 * What an AppComponentFlatV2 stores: its port lists and their domains.
 * @typedef {AppComponentFlatFields & {_ports: Array<number|string>, _containerPorts: Array<number|string>,
 *   _domains: string[]}} AppComponentFlatV2Fields
 */

/**
 * What every v1-v8 component stores, read without knowing its version: a field
 * a version does not store reads undefined.
 * @typedef {LegacyComponentBaseFields & {
 *   _name: string, _description: string, _repotag: string, _commands: string[], _containerData: string,
 *   _cpu: number, _ram: number, _hdd: number,
 *   _tiered?: boolean|undefined,
 *   _cpubasic?: number|undefined, _cpusuper?: number|undefined, _cpubamf?: number|undefined,
 *   _rambasic?: number|undefined, _ramsuper?: number|undefined, _rambamf?: number|undefined,
 *   _hddbasic?: number|undefined, _hddsuper?: number|undefined, _hddbamf?: number|undefined,
 *   _environmentParameters?: string[]|undefined, _enviromentParameters?: string[]|undefined,
 *   _repoauth?: string|undefined, _secrets?: string|undefined}} LegacyComponentFields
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

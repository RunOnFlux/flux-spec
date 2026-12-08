// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/** @import { V9Document, PlacementData, DependencyEdge, V9Activation, V9Contacts, V9Content, V9Grants, V9Marketplace, V9Network, V9Submission } from '../v9Types.js' */

/**
 * A spec document as plain JSON: any object until the version's schema has
 * judged it. The fields a v1-v9 document or a v1-v8 container may carry are
 * named, each unchecked.
 * @typedef {Record<string, unknown> & Partial<Record<SpecFieldName, unknown>>} SpecBlob
 */

/**
 * A field a v1-v9 document or a v1-v8 container may carry.
 * @typedef {'version'|'name'|'description'|'owner'|'instances'|'hash'|'height'
 *   |'port'|'ports'|'containerPort'|'containerPorts'|'domains'|'enviromentParameters'|'environmentParameters'
 *   |'commands'|'containerData'|'cpu'|'ram'|'hdd'|'tiered'|'cpubasic'|'cpusuper'|'cpubamf'
 *   |'rambasic'|'ramsuper'|'rambamf'|'hddbasic'|'hddsuper'|'hddbamf'|'repotag'|'repoauth'|'secrets'
 *   |'compose'|'contacts'|'geolocation'|'expire'|'nodes'|'staticip'|'enterprise'|'datacenter'
 *   |'ttl'|'components'|'network'|'placement'|'assignment'|'marketplace'|'telemetry'|'content'
 *   |'grants'|'referral'|'activation'|'dependencies'} SpecFieldName
 */

/**
 * The fields every spec version stores; what each version stores besides is
 * its own record.
 * @typedef {Object} FluxAppSpecBaseFields
 * @property {number} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {number} instances
 */

/**
 * What a FluxAppSpecV9 stores: the fields of its canonical document but the
 * components, placement, assignment and telemetry, which it builds into
 * objects of their own.
 * @typedef {Object} FluxAppSpecV9Fields
 * @property {9} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {number} instances
 * @property {number} ttl - seconds
 * @property {V9Network} network
 * @property {V9Contacts} contacts
 * @property {V9Marketplace|null} marketplace
 * @property {V9Content|null} content
 * @property {V9Grants|null} grants
 * @property {string|null} referral
 * @property {V9Activation} activation
 * @property {Object<string, DependencyEdge>|null} dependencies - by target app name
 */

/**
 * A validated spec document: every version carries its version, name and owner.
 * @typedef {SpecBlob & {version: number, name: string, owner: string}} SpecDocument
 */

/**
 * What an upgrade needs beyond the spec.
 * @typedef {Object} UpgradeOptions
 * @property {number|undefined} [confirmationHeight] - the height the spec was last
 *   confirmed at; required for a spec that states its term in blocks
 * @property {(function(string): Promise<unknown>)|undefined} [resolveStorageRef] - fetches the
 *   payload, any JSON value, a Flux Storage link holds; required for a spec
 *   that has one
 */

/**
 * What an upgrade answers: the document in the next version's shape, what it
 * changed, the geolocation entries it could not carry, and whether it inlined
 * values the spec kept in Flux Storage.
 * @typedef {{document: SpecDocument, warnings: string[],
 *   unresolvedRegions: UnresolvedRegion[], inlinedSecrets: boolean}} UpgradeResult
 */

/**
 * An upgraded document and the class of the version it is now, which judges it.
 * @typedef {{upgraded: UpgradeResult, VersionClass: import('../types.js').AppSpecClass}} Upgrade
 */

/**
 * A registration's fields: the spec and when it is signed. A registration
 * always buys a term.
 * @typedef {Object} RegistrationFields
 * @property {typeof import('../event/appEventType.js').APP_EVENT_TYPE.REGISTER} type
 * @property {import('../types.js').AppSpec} spec - a cleartext spec, or the OpenedSpec of a private one
 * @property {number} timestamp - milliseconds since epoch
 */

/**
 * The registration an update replaces: its spec, and the block its term ends
 * at (null for a term that ends at a time). flux-spec-backend's RegisteredSpec
 * is one.
 * @typedef {{spec: import('../types.js').AppSpec | import('../types.js').SealedSpecIdentity,
 *   expiresAtHeight: number | null}} UpdatedRegistration
 */

/**
 * An update's fields: the spec, when it is signed, whether it buys a new term,
 * the registration it replaces and the chain height it is built at. An update
 * that buys no new term keeps the term it replaces.
 * @typedef {Object} UpdateFields
 * @property {typeof import('../event/appEventType.js').APP_EVENT_TYPE.UPDATE} type
 * @property {import('../types.js').AppSpec} spec - a cleartext spec, or the OpenedSpec of a private one
 * @property {number} timestamp - milliseconds since epoch
 * @property {boolean} extend - true buys a new term; false keeps the one it replaces
 * @property {UpdatedRegistration} updating
 * @property {number} height
 */

/**
 * The fields a version's message is built from.
 * @typedef {RegistrationFields | UpdateFields} MessageFields
 */

/**
 * A private v8 spec's seal: the CryptoProvider of the node key the app is
 * sealed to (spec-crypto's RsaWrapProvider).
 * @typedef {{provider: import('../provider/CryptoProvider.js').CryptoProvider}} RsaWrapSeal
 */

/**
 * A private v9 spec's seal: a TransportCryptoProvider and the attested node
 * key it seals to.
 * @typedef {{provider: import('../transport/TransportCryptoProvider.js').TransportCryptoProvider,
 *   recipient: import('../transport/recipient.js').AttestedTransportKey}} HpkeViewSeal
 */

/**
 * The seal a private spec's channel takes, by its view mechanism.
 * @typedef {RsaWrapSeal | HpkeViewSeal} MessageSeal
 */

/**
 * How a version's message is built: `build` for a spec carried as it is,
 * cleartext or already sealed; `seal` for a private spec, absent for a version
 * with no private form.
 * @typedef {{build(fields: MessageFields): import('../event/AppEvent.js').AppEvent | import('../event/AppEventLegacy.js').AppEventLegacy,
 *   seal?(fields: MessageFields, seal: MessageSeal): Promise<import('../event/AppEvent.js').AppEvent | import('../event/AppEventLegacy.js').AppEventLegacy>}} MessageBuilder
 */

/**
 * What an unsigned v1-v8 message is built from.
 * @typedef {Object} LegacyEventFields
 * @property {'fluxappregister'|'fluxappupdate'} type
 * @property {import('../types.js').AppSpec|import('./SealedSpecBase.js').SealedSpecBase} spec - a
 *   v1-v8 spec, cleartext or sealed by its owner
 * @property {number} timestamp - milliseconds since epoch
 */

/**
 * Builds the crypto provider that opens and seals an app's specs, registered
 * on a sealed spec class at startup.
 * @typedef {(name: string, owner: string) => import('../provider/CryptoProvider.js').CryptoProvider
 *   | Promise<import('../provider/CryptoProvider.js').CryptoProvider>} CryptoProviderFactory
 */

/**
 * The cleartext metadata every sealed spec carries, readable without the key.
 * @typedef {Object} SealedMetadata
 * @property {number} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {number} instances
 * @property {number} [ttl] - v9: seconds the app is paid to live for
 * @property {number} [expire] - v8: the subscription length in blocks
 * @property {?import('../v9Types.js').V9Grants} [grants] - v9: the owner
 *   generation records the spec stands on
 */

/**
 * A sealed v9 spec's cleartext metadata (METADATA_KEYS): the fields the wire
 * form always carries, and those it leaves out at their default.
 * @typedef {SealedMetadata
 *   & Pick<V9Document, 'version'|'name'|'description'|'owner'|'instances'|'ttl'>
 *   & Pick<V9Submission, 'placement'|'grants'>} SealedV9Metadata
 */

/**
 * The sealed half of a v9 container: exactly these four fields.
 * @typedef {{algorithm: 'AES-256-GCM', ciphertext: string, nonce: string, tag: string}} SealedV9Payload
 */

/**
 * The context `validateSemantics` takes, and a spec door with its chain.
 *
 * - `purpose`: a ValidationPurpose value; REGISTRATION when absent.
 * - `encrypted`: whether the spec will be broadcast sealed; set only by a door,
 *   from PRIVATE_SUBMISSION.
 * - `height`: the chain height a submission is judged at; the frozen versions
 *   gate some rules by it.
 * - a symbol key: a flag internal to this package, which no caller outside it can name.
 * @typedef {{purpose?: string|undefined, encrypted?: boolean|undefined, height?: number|undefined}
 *   & {[internal: symbol]: boolean|undefined}} ValidationContext
 */

/**
 * The context a spec door takes: the chain the spec is on, and the validation context.
 * @typedef {ValidationContext & {chain: import('../Chain.js').Chain}} DoorContext
 */

/**
 * A geolocation entry an upgrade could not carry into the current version:
 * the entry as the legacy spec wrote it, the list it was on, and the place it
 * named as far as it could be read.
 * @typedef {{entry: string, list: 'allow'|'deny', country?: string, region?: string}} UnresolvedRegion
 */

/**
 * One version of a marketplace template as the marketplace serves it. Fields the
 * marketplace adds for its own listing are not read.
 * @typedef {Object} MarketplaceTemplateDocument
 * @property {string} uuid
 * @property {number} templateVersion
 * @property {SpecBlob} spec - the v9 submission every deployment starts from, without owner or contacts
 * @property {boolean} [useConfig] - whether a deployment names one of `configs`
 * @property {Array<{id: string, overrides?: SpecBlob}>} [configs] - the tiers, each overriding part of `spec`
 * @property {string[]} [userConfigurable] - the locations a deployer may change
 */

/**
 * Whether a deployed spec is a deployment of a template, and if not, why: each
 * location that differs, and each `userConfigurable` entry that names nothing.
 * @typedef {{matches: boolean, mismatches: string[], unresolved: string[]}} TemplateVerdict
 */

/**
 * A v7 component's PGP-encrypted secrets, by the component that carries them.
 * @typedef {{componentName: string, secrets: string}} ComponentSecrets
 */

/**
 * A v7 component's encrypted registry credential, by the component that carries it.
 * @typedef {{componentName: string, repoauth: string}} ComponentRepoauth
 */

/**
 * A v9 spec with its defaults in place and its projections not yet derived:
 * `instances` and `placement.mode` as the author left them.
 * @typedef {Omit<V9Document, 'instances'|'placement'> & {instances?: number,
 *   placement: Omit<PlacementData, 'mode'> & {mode?: PlacementData['mode']}}} V9Defaulted
 */

/**
 * A v9 spec with its projections derived.
 * @typedef {V9Document} V9Derived
 */

export {};

// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A decision's fields, as AppDecision documents them, in its stored form.
 * @typedef {Object} AppDecisionFields
 * @property {string} hash
 * @property {string} name
 * @property {number} height
 * @property {number} txIndex
 * @property {string} txid
 * @property {number} valueSat
 * @property {?number} blockTime
 * @property {'registration'|'update'} type
 * @property {'applied'|'refused'} decision
 * @property {?string} reason
 * @property {?string} fee
 * @property {?string} uuid
 * @property {?string} identity
 * @property {?number} termStart
 * @property {number} ruleVersion
 */

/**
 * The payment half of an app message record (PAYMENT_FIELDS): the chain scan's
 * facts about the hash's first payment, the sync state that rides on it and the
 * chain's verdicts on it.
 * @typedef {Object} AppMessagePayment
 * @property {string} txid
 * @property {number} height
 * @property {number} [txIndex] - absent until the payment's position in its block is known
 * @property {number} value - satoshis
 * @property {?number} [blockTime] - seconds; null until the confirming block's time is known
 * @property {number} [syncAttempts]
 * @property {number} [nextRetryHeight]
 * @property {number} [retryFromHeight]
 * @property {boolean} [messageNotFound]
 * @property {boolean} [notOnChain]
 * @property {boolean} [voided]
 * @property {number} [replaced] - the tip a reorganisation replaced it at
 */

/**
 * The contents half of an app message record (CONTENTS_FIELDS): a signed event
 * as it was signed.
 * @typedef {Object} AppMessageContents
 * @property {'fluxappregister'|'fluxappupdate'|'zelappregister'|'zelappupdate'} type - as signed: a v1 message
 *   signs the zelapp names
 * @property {1|2} version - the envelope version
 * @property {import('@runonflux/flux-spec').SpecBlob} appSpecifications - the spec as signed, which a door parses
 * @property {string} [contentHash]
 * @property {number} timestamp - milliseconds since epoch
 * @property {boolean} [extend]
 * @property {string} signature
 * @property {?string} [arcaneAttestation] - present for a sealed spec
 * @property {import('@runonflux/flux-spec').ContentManifestDocument} [contentManifest]
 */

/**
 * The temporary pool's facts about contents the chain has not paid (POOL_FIELDS).
 * @typedef {Object} AppMessagePool
 * @property {Date} [receivedAt]
 * @property {Date} [payableUntil]
 * @property {number} [windowClosedAt] - the height the window was seen closed at
 * @property {string} [clientTag]
 * @property {number} [clientTagHeight]
 * @property {number} [clientTagCap]
 * @property {AdmissionOrigin} [origin] - the admitting node's signature over the admitted message
 * @property {string} [originKey]
 */

/**
 * What signs a node's message in version 1: the node's public key.
 * @typedef {{version: 1, timestamp: number, pubKey: string, signature: string}} KeySignedEnvelope
 */

/**
 * What signs a node's message in version 2: the node's collateral outpoint and
 * the certificate its node key made of the runtime key that signed.
 * @typedef {{version: 2, timestamp: number, from: string, cert: string, signature: string}} CollateralSignedEnvelope
 */

/**
 * What signs a node's message, in the form it was signed.
 * @typedef {KeySignedEnvelope|CollateralSignedEnvelope} SignedEnvelope
 */

/**
 * A node's signature over a message it admitted, as the node broadcast frame
 * carries it.
 * @typedef {SignedEnvelope} AdmissionOrigin
 */

/**
 * What an AppMessage is made of: its hash and the halves it holds.
 * @typedef {Object} AppMessageFields
 * @property {string} hash
 * @property {?AppMessagePayment} [payment]
 * @property {?AppMessageContents} [contents]
 * @property {?AppMessagePool} [pool] - only beside contents
 */

/**
 * An app message's stored form: its hash and the fields of whichever halves it holds.
 * @typedef {{hash: string} & Partial<AppMessagePayment> & Partial<AppMessageContents> & Partial<AppMessagePool>} AppMessageRecord
 */

/**
 * An app message as AppMessages stores it: its stored form and the fields
 * derived from it (MESSAGE_DERIVED_FIELDS).
 * @typedef {AppMessageRecord & {paid: boolean, held: boolean, nameKey?: string}} StoredAppMessage
 */

/**
 * A payment as the chain scan finds it.
 * @typedef {Object} ScannedPayment
 * @property {string} hash - the message hash it pays
 * @property {string} txid
 * @property {number} height
 * @property {number} [txIndex]
 * @property {number} value - satoshis
 * @property {?number} [blockTime] - seconds
 * @property {boolean} [voided]
 */

/**
 * A payment AppMessages.insertWhole takes: a scanned payment without its hash,
 * and the state a payment carries.
 * @typedef {Omit<ScannedPayment, 'hash'> & Pick<AppMessagePayment, 'syncAttempts'|'nextRetryHeight'|'retryFromHeight'|'messageNotFound'|'notOnChain'>} CarriedPayment
 */

/**
 * An app message's contents as signed, with its hash.
 * @typedef {AppMessageContents & {hash: string}} SignedContents
 */

/**
 * One whole record AppMessages.insertWhole adds: a hash's payment, contents or both.
 * @typedef {Object} WholeMessage
 * @property {string} hash
 * @property {?CarriedPayment} [payment]
 * @property {?SignedContents} [contents]
 */

/**
 * The hashes whose payment was recorded, those whose earlier payment stands,
 * and those of the recorded whose payment replaced one the chain does not hold
 * or a reorganisation replaced.
 * @typedef {{recorded: string[], standing: string[], replaced: string[]}} RecordedPayments
 */

/**
 * The hashes whose contents a call held, and those whose record already held some.
 * @typedef {{stored: string[], alreadyStored: string[]}} StoredContents
 */

/**
 * A payment's position in its block, and the height the chain holds it at.
 * @typedef {{txIndex: number, height: number}} PaymentPosition
 */

/**
 * A payment recorded without its position in the block.
 * @typedef {{hash: string, txid: string, height: number}} UnplacedPayment
 */

/**
 * A payment a reorganisation replaced.
 * @typedef {{hash: string, txid: string}} ReplacedPayment
 */

/**
 * A filter on apps by message hash, owner and name, each optional; a stated field must match.
 * @typedef {{hash?: string|undefined, owner?: string|undefined, name?: string|undefined}} AppFilter
 */

/**
 * How a viewer obtains a sealed spec's cleartext: one of VIEW_MECHANISM.
 * @typedef {typeof import('@runonflux/flux-spec').VIEW_MECHANISM[keyof typeof import('@runonflux/flux-spec').VIEW_MECHANISM]} ViewMechanism
 */

/**
 * A sealed v8 spec's cleartext metadata: the raw v8 fields outside the enterprise blob.
 * @typedef {import('@runonflux/flux-spec').SealedMetadata & {version: 8, description: string, instances: number,
 *   geolocation: string[], expire: number, nodes: string[], staticip: boolean,
 *   datacenter?: boolean}} SealedV8Metadata
 */

/**
 * What a RegisteredSpec is made of: its spec, the event it came from, and the
 * app it belongs to.
 * @typedef {Object} RegisteredSpecFields
 * @property {import('../types.js').StoredSpec} spec - Spec or encrypted spec instance
 * @property {string} hash - Message hash linking to the originating AppEvent
 * @property {number} height - Block height when this version became active
 * @property {?number} [registeredAt] - Unix timestamp from confirming block (null for v1-v8)
 * @property {?string} [contentHash] - v9 content identity (SHA-256 of the cleartext
 *   canonical); null for v1-8 (the legacy envelope has no contentHash)
 * @property {?string} [identity] - The app-identity segment every container
 *   identifier for this app is built from. Stated here rather than computed from
 *   the name, because a name is a lease: it is released on expiry and can be taken
 *   by someone else, while the volumes, syncthing folders and ports an identifier
 *   addresses outlive that handover. Null means unstated, and `DeploymentSpec.fromSpec`
 *   then falls back to the name.
 * @property {?string} [uuid] - Which app INSTANCE this is, as opposed to which
 *   name it currently answers to: `appUuid(name, registrationHash)`, derived
 *   identically by every node from the registration message. Never on the wire and
 *   never in the spec schema, so it needs no schema version or fork, and legacy
 *   registrations get one from the same inputs.
 */

/**
 * What a content manifest ranks by: the ownership height, then the version within it.
 * @typedef {{ownedFrom: number, version: number}} ManifestRank
 */

/**
 * The gossip body a content manifest travels in: the manifest, and the app name it names.
 * @typedef {Record<string, unknown> & {manifest: import('@runonflux/flux-spec').ContentManifestDocument, appName?: string}} ManifestBody
 */

/**
 * A node broadcast a content manifest arrived in: its signature facts and the body.
 * @typedef {Record<string, unknown> & {data: ManifestBody}} ManifestBroadcast
 */

/**
 * What a StoredContentManifest is made of.
 * @typedef {Object} StoredContentManifestFields
 * @property {string} identity - the app identity
 * @property {string} hash - the manifest's hash
 * @property {number} version
 * @property {number} ownedFrom
 * @property {?string} [signer] - the owner whose signature the node found over it;
 *   null while it is held for an app the node has not listed
 * @property {ManifestBody} data
 * @property {?Record<string, unknown>} [envelope] - the node broadcast's signature facts
 * @property {boolean} [applied] - whether this node delivered its content to the app
 * @property {?Date} [receivedAt]
 * @property {?Date} [expireAt] - when a held record expires
 */

/**
 * A content manifest's stored form (MANIFEST_RECORD_FIELDS).
 * @typedef {Object} StoredContentManifestRecord
 * @property {string} identity
 * @property {string} hash
 * @property {number} version
 * @property {number} ownedFrom
 * @property {?string} signer
 * @property {ManifestBody} data
 * @property {Record<string, unknown>} [envelope]
 * @property {boolean} applied
 * @property {Date} [receivedAt]
 * @property {Date} [expireAt]
 */

/**
 * A record as AppRegistry stores it: the registered spec's stored fields, its
 * registration's fields and the derived fields, flat. Every record names its app.
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {name: string, nameKey?: string, expiresAtHeight?: number,
 *   expiresAtTime?: number, pinTargets?: string[]}} StoredRegistryRecord
 */

/**
 * A record as HostedInstances stores it: a registry record's fields and the
 * instance's own, flat. Every record names its app.
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {name: string, nameKey?: string, replica?: ?string,
 *   owed?: ?OwedRemoval, move?: Record<string, unknown>}} StoredHostedInstance
 */

/**
 * A hosted instance's removal in progress.
 * @typedef {{since: number, reason: ?string, force: boolean, broadcast: boolean}} OwedRemoval
 */

/**
 * What a HostedInstance is made of.
 * @typedef {Object} HostedInstanceFields
 * @property {import('./RegisteredSpec.js').RegisteredSpec} record - the app as registered
 * @property {?string} [replica] - the named replica this instance runs as
 * @property {?OwedRemoval} [owed] - a removal in progress
 * @property {?Map<string, string>} [componentKeys] - each component's key by
 *   name, as this node derived it for the registered record (componentKeysFor):
 *   what the component's container, data and folder are named by. Null when the
 *   node derived none, and each component is then keyed by its name. It holds
 *   component names, which an encrypted app keeps sealed, so it never leaves
 *   the node: the registered record, which is what is served, does not carry it.
 * @property {Map<string, string[]>} [formerNames] - by component key, the names
 *   the component held before its current one, oldest first (formerNamesFor);
 *   a component that never held another name has no entry. Kept on the node
 *   for the same reason as the keys.
 */

/**
 * A hosted instance whose stored form carries a move onto the identity, with the move.
 * @typedef {{record: import('./HostedInstance.js').HostedInstance, move: Record<string, unknown>}} LegacyMove
 */

/**
 * A syncthing folder a component shares its data under.
 * @typedef {{id: string, path: string}} SyncFolder
 */

/**
 * A component's block in an instance's resources, as COMPONENT_RESOURCE_FIELDS
 * documents it.
 * @typedef {Object} ComponentResourceBlock
 * @property {string} identifier
 * @property {{reference: string, digest: ?string}} image
 * @property {Array<{port: number, opened: Array<'ufw'|'upnp'>}>} hostPorts
 * @property {?{file: string, disk: string, fsUuid: ?string, mountDir: string}} volume - `fsUuid` null while
 *   the node vouches for no filesystem stamp on the image
 * @property {Array<{path: string, kind: 'file'|'dir'}>} mountSources
 * @property {?SyncFolder} syncFolder
 * @property {string[]} aliases
 * @property {?{name: string}} mesh
 * @property {?{dir: string}} tls
 */

/**
 * The names a node knows when it starts on a component: the identifier, the
 * image reference it is pulled by, its syncthing folder and its network aliases.
 * @typedef {{identifier: string, image: string, syncFolder?: ?SyncFolder, aliases?: string[]}} NewBlockFacts
 */

/**
 * What an InstanceResources is made of.
 * @typedef {Object} InstanceResourcesFields
 * @property {string} name - the instance's app name
 * @property {?string} [replica] - the named replica the instance runs as
 * @property {?Date} [placedAt] - when this node took the instance
 * @property {?{name: string}} [network] - the app's docker network
 * @property {Record<string, ComponentResourceBlock>} [components] - a block per component key
 */

/**
 * An instance's resources as stored (RESOURCES_DOCUMENT_FIELDS).
 * @typedef {{name: string, replica: ?string, placedAt: ?Date, network: ?{name: string},
 *   components: Record<string, ComponentResourceBlock>}} InstanceResourcesDocument
 */

/**
 * An instance's resources as InstanceResourceStore stores them: the document
 * and the fields derived from it (RESOURCES_DERIVED_FIELDS).
 * @typedef {InstanceResourcesDocument & {nameKey: string, identifiers: string[], syncFolderIds: string[]}} StoredInstanceResources
 */

/**
 * The ownership and mode a bind-mount source is given.
 * @typedef {{uid: number, gid: number, mode: string}} MountPerms
 */

/**
 * A resolved bind mount, in the Docker Engine API's shape, with the source's
 * kind and the ownership the node gives it; `perms` null or absent takes the
 * data-mount default.
 * @typedef {Object} DeploymentMount
 * @property {'bind'} Type
 * @property {string} Source - an absolute host path
 * @property {string} Target - an absolute container path
 * @property {boolean} ReadOnly
 * @property {{Propagation: 'rprivate'}} BindOptions
 * @property {string} sourceType - 'directory' or 'file'
 * @property {?MountPerms} [perms]
 */

/**
 * A content-blob mount: the resolved host source path and the signed plaintext hash.
 * @typedef {{source: string, hash: string}} ContentBlobMount
 */

/**
 * A content-slot mount: the slot name, the resolved host source path, the
 * delivery and reaction axes, and the perms the injected file is given.
 * @typedef {{slot: string, source: string, atomic: boolean,
 *   onUpdate: ?import('@runonflux/flux-spec').MountOnUpdate, perms: MountPerms}} ContentSlotMount
 */

/**
 * A container port bound to a host port.
 * @typedef {{hostPort: number, containerPort: number, protocol: import('@runonflux/flux-spec').PortProtocol}} PortBinding
 */

/**
 * A host port and its protocol.
 * @typedef {{hostPort: number, protocol: import('@runonflux/flux-spec').PortProtocol}} HostPortBinding
 */

/**
 * A port's load-balancing entry in its canonical form.
 * @typedef {import('@runonflux/flux-spec').LoadBalancingEntryData
 *   | import('@runonflux/flux-spec').LegacyRouteEntry} DeploymentLbEntry
 */

/**
 * A load-balancing entry with the host port of the port it routes.
 * @typedef {DeploymentLbEntry & {hostPort: number|undefined}} ResolvedLbEntry
 */

/**
 * One load-balancer route of a DeploymentSpec: the entry, the component and
 * port it routes, and whether it was synthesized because the spec version
 * routes every port.
 * @typedef {ResolvedLbEntry & {componentName: string, portKey: string, inferred: boolean}} DeploymentRoute
 */

/**
 * What a DeploymentComponent is made of: one component of a DeploymentSpec, resolved.
 * @typedef {Object} DeploymentComponentFields
 * @property {string} name
 * @property {string} appName
 * @property {string} identifier
 * @property {string} componentKey
 * @property {?string} [syncFolderId] - absent when the view was built without the
 *   app's registration version or its recorded names
 * @property {?string} replica
 * @property {string[]} networkAliases
 * @property {string[]} qualifiedNetworkAliases
 * @property {string} hostname
 * @property {string} networkName
 * @property {?string} identity
 * @property {?string} dir - the host dir; null for a stateless component
 * @property {string} image
 * @property {string} imageAuth
 * @property {number} cpu
 * @property {number} memory
 * @property {number} storage
 * @property {number} swapGb
 * @property {number} rootFsGb
 * @property {boolean} rootFsIncludesImage
 * @property {DeploymentMount[]} mounts
 * @property {ContentBlobMount[]} contentBlobs
 * @property {ContentSlotMount[]} contentSlots
 * @property {string[]} injectedSyncExcludes
 * @property {string[]} injectedContentFiles
 * @property {Readonly<Record<string, import('@runonflux/flux-spec').Port>>} ports
 * @property {Readonly<Record<string, import('@runonflux/flux-spec').Port>>} namedPorts
 * @property {Readonly<Record<string, import('@runonflux/flux-spec').MeshPort>>} meshPorts
 * @property {PortBinding[]} portBindings
 * @property {HostPortBinding[]} hostPortBindings
 * @property {number[]} hostPorts
 * @property {?Record<string, ResolvedLbEntry>} loadBalancing
 * @property {boolean} routesEveryPort
 * @property {Readonly<Record<string, string>>} env
 * @property {Readonly<Record<string, string>>} secretEnvironment
 * @property {string[]} cmd
 * @property {string[]} entrypoint
 * @property {boolean} init
 * @property {boolean} autoUpdate
 * @property {'always'|'onFailure'|'never'} restartPolicy
 * @property {?import('@runonflux/flux-spec').ShutdownSettings} shutdown
 * @property {?import('@runonflux/flux-spec').PreStopHook} preStop
 * @property {?import('@runonflux/flux-spec').LivenessProbe} livenessProbe
 * @property {?Readonly<Record<string, import('@runonflux/flux-spec').Dependency>>} dependsOn
 * @property {?import('@runonflux/flux-spec').SyncSettings} sync
 */

/**
 * The names recorded for the components a node has started on, by component key.
 * @typedef {Record<string, {syncFolderId: ?string, aliases: string[]}>} RecordedNames
 */

/**
 * How DeploymentSpec.fromSpec builds its view.
 * @typedef {Object} DeploymentOptions
 * @property {?string} replica - Named replica to deploy: each
 *   component resolves to its effective view (per-replica hostPort/env
 *   overrides deep-merged) before projection. null = the components as
 *   declared — a loose instance, or a deliberate spec-level view (pricing,
 *   which every node must agree on).
 *
 *   REQUIRED, and nullable rather than optional: the declared view is right
 *   for a spec-level read and wrong for anything addressing a deployed
 *   container: on a co-located node
 *   the declared view carries a sibling's ports and unqualified identifiers.
 *   Callers state which they mean.
 * @property {string|undefined} [identity] - The app-identity segment container
 *   identifiers are built from, defaulting to the app's name.
 *
 *   A name is a LEASE: it says which app holds it right now, and it can be
 *   released on expiry and taken by someone else. An identity is what one
 *   registration IS, for its whole life and never again after. Container
 *   names, host dirs and everything else that can outlive the app need the
 *   second, and taking them from the name silently makes a lease do an
 *   identity's job — which is how a re-registered name inherits the previous
 *   holder's volumes and leftovers.
 *
 *   So identity is stated rather than derived. `appName` is untouched by it
 *   and still means the name, because consumers that ask "which app is this"
 *   (cert provisioning, teardown lookups, registry auth) are asking the lease
 *   question.
 * @property {number} [registrationVersion] - The version of the message
 *   that registered the app, which decides each component's syncthing folder
 *   id: a folder is shared by every node running the app for the app's whole
 *   life, so its id is fixed by the registration and never moves with an
 *   update or a transfer. An app registered before v9 keeps the 8.x container
 *   name, `flux` and the name form, because 8.x nodes running the same app
 *   name their folder so; a v9 registration's is the container identifier.
 *   An app registered before v9 also keeps that name among its network
 *   aliases. Left out, the view carries no folder id, reading one throws,
 *   and no alias is kept.
 * @property {RecordedNames} [names]
 *   The names recorded for the components the node has started on, by
 *   component key (its name until it first takes one): the syncthing folder id the component's data is shared
 *   under, null for one that shares none, and the network aliases its
 *   container was created with. A component named here takes them as they
 *   are and the registration names nothing about it; one not named here is
 *   named by `registrationVersion`, and where the view states names and no
 *   version it holds no folder id: the node has not started on it.
 * @property {Map<string, string>} [componentKeys] - each component's key, by
 *   name (componentKeysFor): its container identifier, data directory and
 *   folder id are built from the key, its addressing from the name, so a
 *   renamed component keeps its container and data. Left out, each component
 *   is keyed by its name, which suits a view that addresses no container.
 */

/**
 * What a DeploymentSpec is made of.
 * @typedef {Object} DeploymentSpecFields
 * @property {string} appName
 * @property {Record<string, import('./DeploymentComponent.js').DeploymentComponent>} components
 * @property {string[]} startupOrder
 * @property {import('@runonflux/flux-spec').TelemetryEntry|null|undefined} [telemetry]
 * @property {string[]|undefined} [linkedApps]
 * @property {Array<[string, import('@runonflux/flux-spec').DependencyEdge]>|undefined} [appDependencies]
 * @property {boolean|undefined} [meshEnabled]
 * @property {string|null|undefined} [replica]
 * @property {string|null|undefined} [identity]
 */

/**
 * A container label key: one of LABEL_KEYS.
 * @typedef {typeof import('./containerLabels.js').LABEL_KEYS[keyof typeof import('./containerLabels.js').LABEL_KEYS]} LabelKey
 */

/**
 * A verbose transaction as the daemon returns it, in the fields an app payment is read from.
 * @typedef {Object} VerboseTransaction
 * @property {string} txid
 * @property {number} version
 * @property {Array<{valueSat: number, scriptPubKey: {addresses?: string[], asm?: string}}>} vout
 */

/**
 * One resource value fitResources raised.
 * @typedef {{component: string, resource: 'cpu'|'memory'|'persistentStorage', from: number, to: number}} ResourceChange
 */

/**
 * The address rules a read of the running set applies, decided by the node
 * before the read.
 * @typedef {Object} RunningSetRules
 * @property {readonly string[]} [supersededIps] - addresses whose announcement the
 *   node has replaced from a new address: their announcements yield no row
 * @property {Map<string, string>} [translate] - the address each carried
 *   announcement's rows stand at, by the address it was announced at
 * @property {readonly string[]} [offListIps] - addresses off the node list past
 *   its grace: every event at them is left out
 * @property {ReadonlyArray<{keys: readonly string[], before: number|Date}>} [offListReturned] -
 *   addresses back on the list after a departure past the grace, with the instant
 *   of the return (epoch milliseconds or a Date): the events at them broadcast
 *   before it are left out
 */

/**
 * A read of the running set: the instant it is read at, the address rules, and
 * what it is narrowed to.
 * @typedef {Object} RunningSetRead
 * @property {Date} now
 * @property {RunningSetRules} rules
 * @property {?string} [appname] - one app's rows, by name without case
 * @property {?string} [ip] - the rows standing at one address
 * @property {?string} [host] - the rows announced at one host, at any port
 * @property {readonly string[]} [excludeHashes] - specs of another app of the same
 *   name: their rows are left out
 */

/**
 * A value as an announcing node signed it: JSON.
 * @typedef {string|number|boolean|null|AnnouncedList|AnnouncedObject} AnnouncedValue
 */

/**
 * A JSON array an announcing node signed.
 * @typedef {Array<AnnouncedValue>} AnnouncedList
 */

/**
 * A JSON object an announcing node signed.
 * @typedef {{[key: string]: AnnouncedValue}} AnnouncedObject
 */

/**
 * One running replica of an app, where it stands, and until when the row holds.
 * The fields the announcing node signed are its values as it signed them.
 * @typedef {Object} RunningRow
 * @property {string} name - the app's name as announced
 * @property {AnnouncedValue} [hash] - the spec the replica runs
 * @property {string} ip - the address the row stands at
 * @property {?string} outpoint
 * @property {Date} broadcastedAt - the announcement's
 * @property {AnnouncedValue} [runningSince] - the entry's, else the announcement's
 * @property {AnnouncedValue} [osUptime]
 * @property {AnnouncedValue} [staticIp]
 * @property {'active'|'draining'|'stopping'} state
 * @property {?string} replica
 * @property {AnnouncedValue} meshCa
 * @property {AnnouncedValue} meshVoucher
 * @property {AnnouncedValue} meshPort
 * @property {AnnouncedValue} meshMtu
 * @property {AnnouncedValue} meshAnchor
 * @property {Date} expireAt - the announcement's time plus the running expiry, or,
 *   under a node-down certificate newer than it, the certificate's `since` plus the
 *   node-down grace
 */

/**
 * A node's signed broadcast of an app state event, as it arrived: the
 * envelope and the message signed.
 * @typedef {SignedEnvelope & {data: AnnouncedObject}} SignedStateBroadcast
 */

/**
 * The fields of a stored broadcast a syncing peer is served.
 * @typedef {{envelope: SignedEnvelope, data: AnnouncedObject, broadcastedAt: Date, receivedAt: Date, expireAt?: Date}} ServedRow
 */

/**
 * A stored broadcast as a syncing peer is served it: the signed broadcast,
 * the instant it was made and the instant this node took it.
 * @typedef {SignedStateBroadcast & {broadcastedAt: Date, receivedAt: Date, expireAt?: Date}} ServedBroadcast
 */

/**
 * A node's claim on an app it is installing: the app, the node, the replica it
 * claims (null for the app's untagged claim), when the claim was first made
 * (version 2) and when this copy of it was broadcast.
 * @typedef {Object} InstallingClaimRow
 * @property {string} name
 * @property {string} ip
 * @property {?string} replica
 * @property {Date} [announcedAt]
 * @property {Date} broadcastedAt
 * @property {Date} expireAt
 */

/**
 * The claims a message settles: those of the node at `ip` sent at or before
 * `at`, on each app it names (a replica's alone when the entry names one), or
 * on every app when `apps` is empty.
 * @typedef {Object} ClaimRelease
 * @property {string} ip
 * @property {Date} at
 * @property {ReadonlyArray<{name: string, replica?: ?string}>} apps
 */

/**
 * An install error a node reported: the app, the spec it failed to install,
 * the node and what it said.
 * @typedef {Object} InstallErrorRow
 * @property {string} name
 * @property {string} hash
 * @property {string} ip
 * @property {string} error
 * @property {Date} broadcastedAt
 * @property {Date} expireAt
 */

/**
 * What a held message's row holds of the broadcast it arrived in: the
 * envelope, the network path and the peer it came from; each null for a
 * message that arrived by sync.
 * @typedef {{envelope: ?Record<string, unknown>, networkPath: ?unknown[], from: ?string}} HeldArrival
 */

/**
 * One arrival of an app message to hold.
 * @typedef {Object} HeldArrivalWrite
 * @property {Record<string, unknown> & {hash: string}} message
 * @property {boolean} authenticated - whether it arrived over an authenticated link
 * @property {?HeldArrival} arrival - the broadcast it arrived in; null for a synced copy
 * @property {?Record<string, unknown>} admission - what an unpaid message was admitted with; null for a paid one
 * @property {Date} heldAt
 * @property {Date} expireAt
 */

/**
 * A held message's row.
 * @typedef {Object} HeldMessage
 * @property {string} key
 * @property {Record<string, unknown>} message
 * @property {Date} heldAt
 * @property {Date} expireAt
 * @property {Record<string, unknown>} [admission]
 * @property {?Record<string, unknown>} envelope
 * @property {?unknown[]} networkPath
 * @property {?string} from
 * @property {boolean} authenticated
 */

/**
 * A stored app state event as a read hands it out: the fields the read names,
 * as the store holds them.
 * @typedef {Record<string, unknown>} StateEventRow
 */

/**
 * The envelope a node signed a state event in, as a row keeps it beside the
 * message; null or absent for a record taken without one.
 * @typedef {?Record<string, unknown>|undefined} StateEventEnvelope
 */

/**
 * A node's running announcement to record: the signed broadcast, and the
 * outpoint of the node that announced it (null when unresolved; a version 2
 * broadcast names its own).
 * @typedef {Object} RunningAnnouncement
 * @property {SignedStateBroadcast} broadcast
 * @property {?string} outpoint
 */

/**
 * A signed state message to record: the message, the envelope it came in and
 * when this node took it.
 * @typedef {Object} StateMessageWrite
 * @property {Record<string, unknown>} message
 * @property {StateEventEnvelope} [envelope]
 * @property {Date} receivedAt
 */

/**
 * A node-down certificate to record, as its intake judged it: the row key, the
 * address it is filed at, its broadcast and drop instants (ms), why the node
 * dropped and the death it numbers.
 * @typedef {Object} NodeDownWrite
 * @property {string} dedupKey
 * @property {Record<string, unknown> & {subject: string}} certificate
 * @property {?string} ip
 * @property {number} broadcastedAt
 * @property {number} since
 * @property {string} reason
 * @property {?number} death
 * @property {StateEventEnvelope} [envelope]
 * @property {Date} receivedAt
 */

/**
 * The world a grant was made in: its generation, and the height that began it
 * (null for the registration).
 * @typedef {{generation: number, height: ?number}} GrantWorld
 */

/**
 * One holder of an app by its own signed word: its collateral, the public key
 * that signed its newest announcement (null for one signed in version 2), and
 * that announcement's address, time and expiry.
 * @typedef {{collateral: string, key: ?string, ip: string, broadcastedAt: Date, expireAt: Date}} SignedHolder
 */

/**
 * A limit-counter record a node announced: a caller's start under one purpose
 * and key hash, one per session, carrying when it ends (ms).
 * @typedef {Object} LimitCounterRecord
 * @property {'fluxlimitcounterrecord'} type
 * @property {number} version
 * @property {string} purpose
 * @property {string} key
 * @property {string} sessionId
 * @property {number} startedAt
 * @property {number} endsAt
 */

/**
 * A field a confirmed message is read by name.
 * @typedef {keyof StoredAppMessage & string} ConfirmedMessageField
 */

/**
 * A confirmed message read as named fields: each one every confirmed message holds is present.
 * @template {ConfirmedMessageField} K
 * @typedef {Pick<StoredAppMessage, K> & Required<Pick<StoredAppMessage, K & (typeof import('./AppMessage.js').PAYMENT_REQUIRED[number]
 *   | typeof import('./AppMessage.js').CONTENTS_REQUIRED[number])>>} ConfirmedMessageFields
 */

/**
 * A payment field AppMessages.payments reads by name.
 * @typedef {typeof import('./AppMessage.js').PAYMENT_FIELDS[number]} PaymentField
 */

/**
 * A payment read as named fields: each one every payment holds is present.
 * @template {PaymentField} K
 * @typedef {Omit<Pick<StoredAppMessage, 'hash'|K> & Required<Pick<StoredAppMessage, K & typeof import('./AppMessage.js').PAYMENT_REQUIRED[number]>>, 'hash'>} PaymentFields
 */

export {};

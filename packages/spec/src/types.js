/**
 * A spec of any version flux-spec holds: cleartext, or the opened form of a private one.
 * @typedef {import('./spec/FluxAppSpecBase.js').FluxAppSpecBase | import('./spec/OpenedSpec.js').OpenedSpec} AppSpec
 */

/**
 * A component of any spec version.
 * @typedef {import('./component/AppComponentBase.js').AppComponentBase} AppComponent
 */



/**
 * One step of a validation error's path: an object key, or an array index.
 * @typedef {string | number} PathSegment
 */

/**
 * A validation failure as a thrower writes it (the contract is in errorEntry.js).
 * @typedef {object} ErrorEntryInput
 * @property {PathSegment[]} path - where it failed
 * @property {string} code - which rule failed, a code from CODES
 * @property {string} message - prose derived from the code; not contract
 * @property {object} [meta] - every runtime value the message interpolates, by name
 * @property {unknown} [value] - the offending input; withheld unless a scalar
 * @property {boolean} [redacted] - the value is a credential and is withheld
 */

/**
 * A validation failure as ValidationError and CanonicalInvariantError carry it.
 * @typedef {object} ErrorEntry
 * @property {PathSegment[]} path - where it failed
 * @property {string} field - `path` rendered as property-access notation
 * @property {string} code - which rule failed, a code from CODES
 * @property {string} message - prose derived from the code; not contract
 * @property {Record<string, unknown>} [meta] - every runtime value the message interpolates
 * @property {string | number | boolean | null} [value] - the offending scalar, where echoing it is safe
 * @property {true} [redacted] - a value existed and is withheld
 */

/**
 * The class of one spec version, as FluxAppSpecBase.getVersionClass answers it: read
 * for its static members, with the `deserialize` door every version defines. Each
 * version's constructor takes its own arguments.
 * @typedef {{new (fields: import('./spec/types.js').SpecBlob, ...rest: never[]): import('./spec/FluxAppSpecBase.js').FluxAppSpecBase}
 *   & Omit<typeof import('./spec/FluxAppSpecBase.js').FluxAppSpecBase, 'prototype'>
 *   & {prototype: import('./spec/FluxAppSpecBase.js').FluxAppSpecBase,
 *     deserialize(doc: import('./spec/types.js').SpecBlob, context?: import('./spec/types.js').ValidationContext): import('./spec/FluxAppSpecBase.js').FluxAppSpecBase}} AppSpecClass
 */

/**
 * An unsigned app message, of either envelope version: the text its owner signs,
 * what a node verifies before it is signed, and the message a node takes with the
 * owner's signature.
 * @typedef {object} AppMessage
 * @property {string} type - "fluxappregister" or "fluxappupdate"
 * @property {number} version - the envelope version
 * @property {number} timestamp - milliseconds since epoch
 * @property {string} signaturePayload
 * @property {() => Record<string, unknown>} verifyRequest - the body a node's verify route
 *   takes: the envelope fields and the spec for version 2, the canonical spec for version 1
 * @property {(signature: string) => Record<string, unknown>} submission - the body a node's
 *   register or update door takes
 */


export {};

/**
 * A v9 document in canonical form: every field present, a toggle null when off.
 * @typedef {Object} V9Document
 * @property {9} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {number} instances
 * @property {number} ttl
 * @property {Object<string, import('./component/types.js').AppComponentV9Data>} components
 * @property {import('./spec/types.js').V9Network} network
 * @property {import('./placement/types.js').FrozenPlacementData} placement
 * @property {import('./placement/Assignment.js').FrozenAssignmentData|null} assignment
 * @property {import('./spec/types.js').V9Contacts} contacts
 * @property {import('./spec/types.js').V9Marketplace|null} marketplace
 * @property {import('./telemetry/types.js').TelemetryEntry|null} telemetry
 * @property {import('./spec/types.js').V9Content|null} content
 * @property {import('./spec/types.js').V9Grants|null} grants
 * @property {string|null} referral
 * @property {import('./spec/types.js').V9Activation} activation
 * @property {Object<string, import('./spec/types.js').DependencyEdge>|null} dependencies
 */

/**
 * A v9 document as submitted, which the submission schema has accepted: a field
 * left out takes its default.
 * @typedef {Object} V9Submission
 * @property {9} version
 * @property {string} name
 * @property {string} [description]
 * @property {string} owner
 * @property {number} [instances]
 * @property {number} [ttl]
 * @property {Object<string, import('./component/types.js').AppComponentV9Wire>} components
 * @property {Partial<import('./spec/types.js').V9Network>} [network]
 * @property {Partial<import('./placement/types.js').PlacementData>
 *   |Partial<import('./placement/types.js').FrozenPlacementData>} [placement]
 * @property {import('./placement/types.js').AssignmentData
 *   |import('./placement/Assignment.js').FrozenAssignmentData|null} [assignment]
 * @property {Partial<import('./spec/types.js').V9Contacts>} contacts
 * @property {(Omit<import('./spec/types.js').V9Marketplace, 'configId'> & {configId?: ?string})|null} [marketplace]
 * @property {import('./telemetry/types.js').TelemetryEntry|null} [telemetry]
 * @property {import('./spec/types.js').V9Content|null} [content]
 * @property {import('./spec/types.js').V9Grants|null} [grants]
 * @property {string|null} [referral]
 * @property {Partial<import('./spec/types.js').V9Activation>} [activation]
 * @property {Object<string, Partial<import('./spec/types.js').DependencyEdge>>|null} [dependencies]
 */

/**
 * A sync mode: one of the values of `SyncMode`.
 * @typedef {typeof import('./SyncMode.js').SyncMode[keyof typeof import('./SyncMode.js').SyncMode]} SyncModeName
 */

export * from './placement/types.js';

/**
 * One value of a height schedule and the height it takes effect from.
 * @template T
 * @typedef {{from: number, value: T}} ScheduleEntry
 */

/**
 * A content manifest: the content an app's slots hold, signed by its owner.
 * @typedef {object} ContentManifest
 * @property {string} appName
 * @property {string} identity - the app's identity, so the manifest is never valid for a later app of the same name
 * @property {number} version - from 1
 * @property {number} ownedFrom - the height the signer took the app; 0 for a registration's first manifest
 * @property {number} timestamp - unix epoch milliseconds
 * @property {string} ownerSignature
 * @property {Record<string, {hash: string}> | {sealed: Record<string, unknown>}} slots - slot name → content
 *   hash, or the sealed form (SEALED_SLOTS_KEY)
 * @property {ContentRollout} rollout
 */

/**
 * A manifest, with or without its owner's signature.
 * @typedef {Omit<ContentManifest, 'ownerSignature'> & {ownerSignature?: string}} UnsignedContentManifest
 */

/**
 * A validation failure as validateContentManifest reports it: the shared entry
 * contract, an offending container withheld.
 * @typedef {ErrorEntry} ContentManifestEntry
 */

/**
 * What the edges are read from on one component: a component instance or a
 * plain component object.
 * @typedef {object} DependencySource
 * @property {?Record<string, unknown>} [dependsOn] - the components it starts after, by name
 * @property {?{referencedComponents?: () => Iterable<string>,
 *   crossComponentMounts?: ?Record<string, {sourceComponent: string}>}} [persistentStorage]
 */

/**
 * What a v9 app uses beyond its resources, in the one shape every reader of it
 * shares.
 *
 * A node prices an app, gates its features and grades its updates from this
 * and the resource summary. Holding a readable spec it computes the summary
 * from the components; holding a sealed one it reads the copy the container
 * carries in the clear. Both answers come from this function, so what a sealed
 * container declares and what the pricer would count from the cleartext are
 * the same computation.
 *
 * Only what the cleartext half of a sealed container does not already say is
 * here. Instances, placement (static IP, datacenter, geo restriction, named
 * replicas) and encryption itself are read from the container directly.
 *
 * A null answer means "I cannot tell from here" — a sealed v8 spec, whose
 * format carries no summary — and is not an answer of nothing used.
 *
 * @typedef {object} FeatureSummary
 * @property {number} stdPortCount      - standard-tier host ports bound, across instances
 * @property {number} premPortCount     - premium-tier host ports bound, across instances
 * @property {number} customDomainCount - custom domain names across every load balancer
 * @property {number} managedCertCount  - load balancers with managed certificates
 * @property {string[]} flags           - the FEATURE_FLAGS the app uses, sorted, each once
 */

/**
 * A component as port counting reads it: a constructed component, or any
 * component-shaped object.
 * @typedef {object} PortedComponent
 * @property {?Record<string, ?{hostPort?: unknown}>} [ports] - the declared ports, by name
 * @property {(replicaName: string) => PortedComponent} [effectiveForReplica] - a constructed
 *   component's view for one named replica
 */

/**
 * A message a signature base is built from (see the module comment).
 * @typedef {object} HttpMessage
 * @property {string} [method] - a request's method, as sent
 * @property {string} [scheme] - 'http' or 'https'
 * @property {string} [authority] - host[:port] the request was addressed to
 * @property {string} [target] - the origin-form request target: path and query, undecoded
 * @property {number} [status] - a response's status code
 * @property {Record<string, string | string[]>} [headers] - field values, by field name
 */

/**
 * A component identifier: a component name and its parameters.
 * @typedef {{value: string, params: Params}} ComponentIdentifier
 */

/**
 * An owner generation record.
 * @typedef {object} OwnerGenerationRecord
 * @property {string} identity - the app's identity: a v1-v8 app's name, or a v9 app's minted identity
 * @property {string} role - the role whose committee it re-rolls
 * @property {number} generation - from 1
 * @property {number} height - the draw height
 * @property {number} at - when it was signed
 * @property {number} ownedFrom - the height at which its signer took the app
 */

/**
 * What one signed thing ranks by: the height its signer took the app from, and
 * its number within that ownership.
 * @typedef {{ownedFrom: number, number: number}} OwnerSignedRank
 */

/**
 * The one shape for "how big is this app", and the one computation behind it.
 *
 * A node asks this question from two different vantages. Holding a readable
 * spec it can add the components up itself; holding a sealed one it can only
 * read the cleartext summary the owner attached. Both answer in the shape
 * below, in these field names, so a caller screens candidates without knowing
 * which kind of spec it is holding — which is what lets the cheap sealed check
 * run across every candidate and a decrypt happen only for the one selected.
 *
 * A null answer means "I cannot tell from here" — a sealed v8 spec, whose
 * format carries no summary at all — and is not an answer of zero.
 *
 * Units are in the field names on purpose: `memory` that is silently megabytes
 * next to `storage` that is silently gigabytes is how two callers come to
 * disagree.
 *
 * `hostDiskGb` is included rather than left to the caller for the same reason.
 * The node's real constraint is persistent storage plus the container root
 * filesystem plus swap, and a caller that forgets one of the three admits an
 * app the node cannot hold.
 *
 * @typedef {object} ResourceTotals
 * @property {number} cpu            - cores
 * @property {number} memoryMb       - megabytes of RAM
 * @property {number} storageGb      - declared persistent storage
 * @property {number} rootFsGb       - container root filesystem budget
 * @property {number} swapGb         - swap
 * @property {number} hostDiskGb     - storageGb + rootFsGb + swapGb, the disk
 *                                     the node must actually reserve
 * @property {number} componentCount - number of components
 */

/**
 * The fields a sealed container stores in the clear: every total but the derived `hostDiskGb`.
 * @typedef {Omit<ResourceTotals, 'hostDiskGb'>} StoredResourceTotals
 */

/**
 * The resource fields read off one component: a component instance, a decrypted
 * blob, a deployment component, or a fixture. Spec components declare persistent
 * storage as an object (`persistentStorage.sizeGb`); deployment components
 * flatten it to `storage`. Each reader decides what it does with a field that is
 * absent or not a number.
 * @typedef {object} ComponentResources
 * @property {unknown} [cpu] - cores
 * @property {unknown} [memory] - megabytes of RAM
 * @property {unknown} [rootFsGb]
 * @property {unknown} [swapGb]
 * @property {unknown} [storage] - a deployment component's persistent storage, GB
 * @property {?{sizeGb?: unknown}} [persistentStorage] - a spec component's persistent storage
 */

/**
 * A line's fields by name: timestamps, `created`, `targets` and `date` as
 * numbers, `force` as true, every other field as its text.
 * @typedef {Record<string, string | number | boolean>} LineFields
 */

/**
 * A grant line's fields.
 * @typedef {{network: SessionNetwork, fluxid: string, key: string, issued: number, expires: number}} GrantFields
 */

/**
 * A grant revocation line's fields.
 * @typedef {{network: SessionNetwork, fluxid: string, before: number}} GrantRevokeFields
 */

/**
 * A team approval line's fields.
 * @typedef {{network: SessionNetwork, fluxid: string, key: string, id: string, request: string,
 *   digest?: string, targets: number, root: string, issued: number, expires: number}} TeamApprovalFields
 */

/**
 * A delegation line's fields; `scope` is the comma-separated scopes.
 * @typedef {{network: SessionNetwork, fluxid: string, to: string, app: string, scope: string,
 *   id: string, issued: number, expires: number}} DelegationFields
 */

/**
 * A delegation revocation line's fields.
 * @typedef {{network: SessionNetwork, fluxid: string, id: string, expires: number}} DelegationRevokeFields
 */

/**
 * A socket connect line's fields.
 * @typedef {{target: string, namespace: string, created: number, nonce: string}} SocketFields
 */

/**
 * An app instruction line's fields.
 * @typedef {{network: SessionNetwork, fluxid: string, app: string, registration: string,
 *   component?: string, change: AppChange, force?: true, date: number}} AppInstructionFields
 */

/**
 * Each line type's fields, by the line's type.
 * @typedef {{'flux-session-grant': GrantFields, 'flux-session-revoke': GrantRevokeFields,
 *   'flux-team-approval': TeamApprovalFields, 'flux-delegation': DelegationFields,
 *   'flux-delegation-revoke': DelegationRevokeFields, 'flux-socket': SocketFields,
 *   'flux-app-instruction': AppInstructionFields}} LineFieldsByType
 */

/**
 * A parsed line of one of the types `T`: its type and that type's fields.
 * @template {keyof LineFieldsByType} T
 * @typedef {{[K in T]: {type: K, fields: LineFieldsByType[K]}}[T]} ParsedLine
 */

/**
 * The `Authorization` parameters of a FluxGrant credential, by lowercase name.
 * @typedef {{grant: string, sig: string, key: string, delegation?: string, 'delegation-sig'?: string,
 *   approval?: string, 'approval-sig'?: string, proof?: string}} AuthorizationParams
 */

/**
 * The signature parameters of a session request.
 * @typedef {object} RequestSignatureParams
 * @property {number} created - whole seconds
 * @property {string} nonce - 16 bytes as unpadded base64url
 * @property {string} keyid - the session key's thumbprint
 * @property {string} alg - `ed25519` or `ecdsa-p256-sha256`
 */

/**
 * A signed URL's credential.
 * @typedef {{grant: string, sig: string, key: string, signatureInput: string, signature: string}} UrlCredential
 */

/**
 * The parts of an update's spec these rules read, of any spec version.
 * @typedef {object} StandingSpec
 * @property {number} version
 * @property {string} [owner]
 * @property {?Record<string, {persistentStorage?: ?{getMountsWithContentSlot?: () => Array<{contentSlot: string}>}}>} [components]
 * @property {?{manifest?: ?string}} [content]
 * @property {?Record<string, string>} [grants] - generation record hash by role
 */

/**
 * What stands for the app, as the node knows it.
 * @typedef {object} Standing
 * @property {?{owner: string, from: number, original: boolean}} [listed] - the owner the app's
 *   row names and the ownership they hold
 * @property {?(StandingSigned & {slots?: string[]})} [manifest] - the manifest the update stands on,
 *   `slots` the names of the slots it holds
 * @property {Record<string, ?StandingSigned>} [records] - the standing generation record of each role, by role
 */

/**
 * A parsed Dictionary: key → Item or Inner List.
 * @typedef {Map<string, ParsedItem | ParsedInnerList>} ParsedDictionary
 */

/**
 * A use of a sealed field by an app: what the app carries, or carried.
 * @typedef {object} SealedFieldUse
 * @property {string} [appName] - the app carrying it; every live use names one
 * @property {string} owner - the owner of that app when it carried it
 * @property {string} [secrets]
 * @property {string} [repoauth]
 */

/**
 * A submission carrying a sealed field.
 * @typedef {object} SealedFieldSubmission
 * @property {string} appName
 * @property {string} owner - the owner the submission names
 * @property {string} [componentName]
 * @property {boolean} isRegistration
 * @property {string} [secrets]
 * @property {string} [repoauth]
 */
export * from './component/types.js';
export * from './constraints/types.js';
export * from './lb/types.js';
export * from './provider/types.js';
export * from './spec/types.js';
export * from './telemetry/types.js';
export * from './transport/types.js';

/** @typedef {number | string | import('./structuredFields.js').Token | Uint8Array | boolean} BareItem */

/** @typedef {Map<string, BareItem>} Params */

/** @typedef {{value: BareItem, params?: ?Params}} Item */

/** @typedef {{value: Item[], params?: ?Params}} InnerList */

/** @typedef {{value: BareItem, params: Params}} ParsedItem */

/**
 * Something the owner signed that stands: a manifest or a generation record.
 * @typedef {object} StandingSigned
 * @property {string} hash
 * @property {number} ownedFrom - the ownership height it was signed under
 * @property {boolean} specOwnerSigned - its signature verifies against the owner the spec names
 */

/** @typedef {{value: ParsedItem[], params: Params}} ParsedInnerList */

/**
 * When a manifest's content goes live. `activateAt` is unix epoch milliseconds.
 * @typedef {{strategy: 'immediate'}
 *   | {strategy: 'scheduled', activateAt: number}
 *   | {strategy: 'staggered', activateAt: number, staggerSeconds: number}} ContentRollout
 */

/**
 * A network a session line may name.
 * @typedef {(typeof import('./sessionGrant.js').NETWORKS)[number]} SessionNetwork
 */

/**
 * A delegation scope.
 * @typedef {(typeof import('./sessionGrant.js').DELEGATION_SCOPES)[number]} DelegationScope
 */

/**
 * What an app instruction changes.
 * @typedef {(typeof import('./sessionGrant.js').APP_CHANGES)[number]} AppChange
 */

/**
 * A block-time change: blocks from `fromHeight` on are `seconds` apart.
 * @typedef {Readonly<{fromHeight: number, seconds: number}>} BlockTimeChange
 */

/**
 * What may be read of a spec whose contents are sealed: its version and name.
 * @typedef {{readonly sealed: true, readonly version: number, readonly name: string}} SealedSpecIdentity
 */

/**
 * The chain's now: the tip block's unix time in seconds, and the current height.
 * @typedef {{tipBlockTime: number, currentHeight: number}} ChainClock
 */

/**
 * The now an expiry is judged at. A height-based (v1-v8) term reads only the
 * height, so its caller may have no block time; a time-based term refuses one
 * that is absent.
 * @typedef {{tipBlockTime: ?number, currentHeight: number}} ExpiryClock
 */

/**
 * The now a term's end time is read at: a past end is the block time of its
 * height, which `blockTimeAt` looks up; a future end is projected from the tip,
 * which refuses an absent block time.
 * @typedef {ExpiryClock & {blockTimeAt?: (function(number): (number|Promise<number>))|undefined}} TermEndClock
 */

/**
 * Where a paid term ends: at a height (v1-v8) or a block time (v9).
 * @typedef {{height: number, time?: undefined} | {time: number, height?: undefined}} TermExpiry
 */

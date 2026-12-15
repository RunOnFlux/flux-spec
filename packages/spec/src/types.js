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
 * @property {Record<string, unknown>} [meta] - every runtime value the message interpolates, by name
 * @property {unknown} [value] - the offending input; withheld unless a scalar
 * @property {boolean|undefined} [redacted] - the value is a credential and is withheld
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
 * The class of one spec version, as a spec's `_versionClass()` answers it: read
 * for its static members, with the `deserialize` door every version defines. Each
 * version's constructor takes its own arguments.
 * @typedef {{new (fields: never, ...rest: never[]): import('./spec/FluxAppSpecBase.js').FluxAppSpecBase}
 *   & Omit<typeof import('./spec/FluxAppSpecBase.js').FluxAppSpecBase, 'prototype'>
 *   & {prototype: import('./spec/FluxAppSpecBase.js').FluxAppSpecBase,
 *     deserialize(doc: import('./spec/types.js').SpecBlob, context: import('./spec/types.js').DoorContext): import('./spec/FluxAppSpecBase.js').FluxAppSpecBase}} AppSpecClass
 */


export {};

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
 * A content manifest as it travels and is stored, in either form: the content
 * an app's slots hold, signed by its owner. Read it with `contentManifestFrom`.
 * @typedef {object} ContentManifestDocument
 * @property {string} appName
 * @property {string} identity - the app's identity, so the manifest is never valid for a later app of the same name
 * @property {number} version - from 1
 * @property {number} ownedFrom - the height the signer took the app; 0 for a registration's first manifest
 * @property {number} timestamp - unix epoch milliseconds
 * @property {string} ownerSignature
 * @property {Record<string, {hash: string}> | {sealed: Record<string, unknown>}} slots - slot name → content
 *   hash, or the sealed form
 * @property {ContentRollout} rollout
 */

/**
 * A plain content manifest before its owner signs it.
 * @typedef {Omit<ContentManifestDocument, 'ownerSignature'>} UnsignedContentManifestDocument
 */

/**
 * A validation failure in a content manifest, as `ContentManifest.from` reports it: the shared entry
 * contract, an offending container withheld.
 * @typedef {ErrorEntry} ContentManifestEntry
 */

/**
 * What the edges are read from on one component: a component instance or a
 * plain component object.
 * @typedef {object} DependencySource
 * @property {?Record<string, unknown>|undefined} [dependsOn] - the components it starts after, by name
 * @property {?{referencedComponents?: (() => Iterable<string>)|undefined,
 *   crossComponentMounts?: Record<string, {sourceComponent: string}>|null|undefined}|undefined} [persistentStorage]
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
 * Its fields: the standard-tier and premium-tier host ports bound across
 * instances, the custom domain names across every load balancer, the load
 * balancers with managed certificates, and the FEATURE_FLAGS the app uses,
 * sorted, each once.
 *
 * @typedef {Readonly<{
 *   stdPortCount: number,
 *   premPortCount: number,
 *   customDomainCount: number,
 *   managedCertCount: number,
 *   flags: readonly string[],
 * }>} FeatureSummary
 */

/**
 * A component as port counting reads it: a constructed component, or any
 * component-shaped object.
 * @typedef {object} PortedComponent
 * @property {?Record<string, ?{hostPort?: unknown}>|undefined} [ports] - the declared ports, by name
 * @property {((replicaName: string) => PortedComponent)|undefined} [effectiveForReplica] - a constructed
 *   component's view for one named replica
 */

/**
 * A JSON Schema 2020-12 document: its keywords, `$id` among them when it has one.
 * @typedef {{$id?: string, [keyword: string]: unknown}} JsonSchema
 */

/**
 * A message a signature base is built from (see the module comment).
 * @typedef {object} HttpMessage
 * @property {string|undefined} [method] - a request's method, as sent
 * @property {string|undefined} [scheme] - 'http' or 'https'
 * @property {string|undefined} [authority] - host[:port] the request was addressed to
 * @property {string|undefined} [target] - the origin-form request target: path and query, undecoded
 * @property {number|undefined} [status] - a response's status code
 * @property {Record<string, string | string[]>|undefined} [headers] - field values, by field name
 */

/**
 * A component identifier: a component name and its parameters.
 * @typedef {{value: string, params: Params}} ComponentIdentifier
 */

/**
 * An owner generation record's fields, as an OwnerGenerationRecord holds them.
 * @typedef {object} OwnerGenerationRecordFields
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
 * @property {?{sizeGb?: unknown}|undefined} [persistentStorage] - a spec component's persistent storage
 */

/**
 * A line's fields by name: timestamps, `targets` and `date` as numbers,
 * `force` as true, every other field as its text.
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
 * @typedef {{network: SessionNetwork, fluxid: string, id: string, issued: number, expires: number}} DelegationRevokeFields
 */

/**
 * A socket connect line's fields.
 * @typedef {{target: string, namespace: string, issued: number, nonce: string}} SocketFields
 */

/**
 * An app instruction line's fields.
 * @typedef {{network: SessionNetwork, fluxid: string, app: string, registration: string,
 *   component?: string, change: AppChange, force?: true, date: number}} AppInstructionFields
 */

/**
 * A node report line's fields: the node's collateral outpoint and the
 * Content-Digest of the body it reports.
 * @typedef {{network: SessionNetwork, node: string, issued: number, nonce: string, digest: string}} NodeReportFields
 */

/**
 * Each line type's fields, by the line's type.
 * @typedef {{'flux-session-grant': GrantFields, 'flux-session-revoke': GrantRevokeFields,
 *   'flux-team-approval': TeamApprovalFields, 'flux-delegation': DelegationFields,
 *   'flux-delegation-revoke': DelegationRevokeFields, 'flux-socket': SocketFields,
 *   'flux-app-instruction': AppInstructionFields, 'flux-node-report': NodeReportFields}} LineFieldsByType
 */

/**
 * A parsed line of one of the types `T`: its type and that type's fields.
 * @template {keyof LineFieldsByType} T
 * @typedef {{[K in T]: {type: K, fields: LineFieldsByType[K]}}[T]} ParsedLine
 */

/**
 * The `Authorization` parameters of a FluxGrant credential, by lowercase name.
 * @typedef {{grant: string, sig: string, key: string, delegation?: string|undefined,
 *   'delegation-sig'?: string|undefined, approval?: string|undefined, 'approval-sig'?: string|undefined,
 *   proof?: string|undefined}} AuthorizationParams
 */

/**
 * The socket.io handshake `auth` payload: the grant, K as a request's `Authorization`
 * carries it, any delegation, and the socket line with K's signature over it as unpadded
 * base64url.
 * @typedef {Pick<AuthorizationParams, 'grant' | 'sig' | 'key' | 'delegation' | 'delegation-sig'>
 *   & {connect: string, 'connect-sig': string}} SocketAuth
 */

/**
 * An app instruction as it is sent: the instruction line, its signer's signature, and
 * for a delegate signer the delegation and its signature.
 * @typedef {{line: string, sig: string, delegation?: string|undefined,
 *   'delegation-sig'?: string|undefined}} SignedAppInstruction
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
 * @property {string|undefined} [owner]
 * @property {?Record<string, {persistentStorage?: {getMountsWithContentSlot?: (() => Array<{contentSlot: string}>)|undefined}|null|undefined}>|undefined} [components]
 * @property {?{manifest?: string|null|undefined}|undefined} [content]
 * @property {?Record<string, string>|undefined} [grants] - generation record hash by role
 */

/**
 * What stands for the app, as the node knows it.
 * @typedef {object} Standing
 * @property {?{owner: string, from: number, original: boolean}|undefined} [listed] - the owner the app's
 *   row names and the ownership they hold
 * @property {?(StandingSigned & {slots?: string[]|undefined})|undefined} [manifest] - the manifest the update stands on,
 *   `slots` the names of the slots it holds
 * @property {Record<string, ?StandingSigned>|undefined} [records] - the standing generation record of each role, by role
 */

/**
 * A parsed Dictionary: key → Item or Inner List.
 * @typedef {Map<string, ParsedItem | ParsedInnerList>} ParsedDictionary
 */

/**
 * A use of a sealed field by an app: what the app carries, or carried.
 * @typedef {object} SealedFieldUse
 * @property {string|undefined} [appName] - the app carrying it; every live use names one
 * @property {string} owner - the owner of that app when it carried it
 * @property {string|undefined} [secrets]
 * @property {string|undefined} [repoauth]
 * @property {string|undefined} [fingerprint] - pgpPayloadFingerprint of the field it
 *   carries, computed once where the use is read; a refusal takes it in place of the field
 */

/**
 * A submission carrying a sealed field.
 * @typedef {object} SealedFieldSubmission
 * @property {string} appName
 * @property {string} owner - the owner the submission names
 * @property {string|undefined} [componentName]
 * @property {boolean} isRegistration
 * @property {string|undefined} [secrets]
 * @property {string|undefined} [repoauth]
 * @property {string|undefined} [fingerprint] - pgpPayloadFingerprint of the field it
 *   carries; the refusal takes it in place of the field
 */
export * from './component/types.js';
export * from './constraints/types.js';
export * from './lb/types.js';
export * from './provider/types.js';
export * from './spec/types.js';
export * from './telemetry/types.js';
export * from './transport/types.js';
export * from './v9Types.js';

/** @typedef {number | string | import('./structuredFields.js').Token | Uint8Array | boolean} BareItem */

/** @typedef {Map<string, BareItem>} Params */

/** @typedef {{value: BareItem, params?: Params|null|undefined}} Item */

/** @typedef {{value: Item[], params?: Params|null|undefined}} InnerList */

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

/**
 * What a v9 message is built from: its type, spec and signing time, and
 * whether it buys a new term: always, for a registration; for an update, false
 * when absent.
 * @typedef {{type: AppEventType, spec: AppSpec,
 *   timestamp: number, extend?: boolean | undefined}} AppEventFields
 */

/**
 * An app message's type: one of APP_EVENT_TYPE.
 * @typedef {(typeof import('./event/appEventType.js').APP_EVENT_TYPE)[keyof typeof import('./event/appEventType.js').APP_EVENT_TYPE]} AppEventType
 */

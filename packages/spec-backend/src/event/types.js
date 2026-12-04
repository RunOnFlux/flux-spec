// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A wallet's signature check: whether `signature` over `message` was made by `address`.
 * @typedef {(message: string, address: string, signature: string) => Promise<boolean>} SignatureVerifier
 */

/**
 * Whether a signature verified, and the signer it verified for; null when none did.
 * @typedef {{valid: boolean, signer: string|null}} SignatureVerdict
 */

/**
 * Whether a message's hash is the one its fields compute to.
 * @typedef {{valid: boolean}} HashVerdict
 */

/**
 * A RenewalVerdict value.
 * @typedef {typeof import('@runonflux/flux-spec').RenewalVerdict[keyof typeof import('@runonflux/flux-spec').RenewalVerdict]} RenewalVerdictName
 */

/**
 * The app as it stands, as an update is judged against it: its owner, and for a
 * renewal its spec (v1-v8) or its content hash (v9). A RegisteredSpec is one.
 * @typedef {{owner?: string, spec?: ?import('../types.js').StoredSpec, contentHash?: ?string}} PriorState
 */

/**
 * An app message of either envelope version, signed or confirmed.
 * @typedef {import('./SignedAppEvent.js').SignedAppEvent|import('./ConfirmedAppEvent.js').ConfirmedAppEvent
 *   |import('./SignedAppEventLegacy.js').SignedAppEventLegacy} AppEventMessage
 */

/**
 * What an unsigned v1-v8 message is built from.
 * @typedef {Object} LegacyEventFields
 * @property {'fluxappregister'|'fluxappupdate'} type
 * @property {import('@runonflux/flux-spec').AppSpec|import('../domain/SealedSpecBase.js').SealedSpecBase} spec - a
 *   v1-v8 spec, cleartext or sealed by its owner
 * @property {number} timestamp - milliseconds since epoch
 */

/**
 * A v1-v8 message as it is gossiped and stored: the spec, the envelope its owner
 * signed, and the message hash.
 * @typedef {Object} SignedLegacyMessage
 * @property {string} type - "fluxappregister" or "fluxappupdate", or the zel* spelling it was signed with
 * @property {number} version - the envelope version
 * @property {import('@runonflux/flux-spec').SpecBlob} appSpecifications
 * @property {string} hash
 * @property {number} timestamp - milliseconds since epoch
 * @property {string} signature
 */

/**
 * A v1-v8 message as a read door takes it: one from before the rename carries
 * its spec as `zelAppSpecifications`, and a confirmed one the height it was paid at.
 * @typedef {Omit<SignedLegacyMessage, 'appSpecifications'> & {appSpecifications?: import('@runonflux/flux-spec').SpecBlob,
 *   zelAppSpecifications?: import('@runonflux/flux-spec').SpecBlob, height?: number}} StoredLegacyMessage
 */

/**
 * A confirmed v1-v8 message with the chain facts of its payment.
 * @typedef {SignedLegacyMessage & {txid: string, height: number, valueSat: number}} ConfirmedLegacyMessage
 */

/**
 * The fields of a signed v1-v8 message.
 * @typedef {Object} SignedLegacyFields
 * @property {string} originalType - the type as signed, zel* or flux*
 * @property {import('../types.js').StoredSpec} spec
 * @property {number} version - the envelope version
 * @property {string} hash
 * @property {number} timestamp - milliseconds since epoch
 * @property {string} signature
 */

/**
 * The fields of a confirmed v1-v8 message.
 * @typedef {SignedLegacyFields & {txid: string, height: number, valueSat: number}} ConfirmedLegacyFields
 */

/**
 * A v9 message as it is gossiped and held until its payment confirms.
 * @typedef {Object} SignedMessage
 * @property {string} type - "fluxappregister" or "fluxappupdate"
 * @property {number} version - the envelope version
 * @property {import('@runonflux/flux-spec').SpecBlob} appSpecifications
 * @property {string} contentHash - the SHA-256 of the canonical cleartext spec
 * @property {string} hash
 * @property {number} timestamp - milliseconds since epoch
 * @property {boolean} extend - whether the message buys a new term
 * @property {string} signature
 * @property {?string} [arcaneAttestation] - present for a sealed spec
 * @property {import('@runonflux/flux-spec').ContentManifest} [contentManifest] - the manifest an update carries
 */

/**
 * A v9 message as a read door takes it: `extend` absent reads as false.
 * @typedef {Omit<SignedMessage, 'extend'> & {extend?: boolean}} StoredMessage
 */

/**
 * A confirmed v9 message with the chain facts of its payment.
 * @typedef {SignedMessage & {txid: string, height: number, valueSat: number, registeredAt: number}} ConfirmedMessage
 */

/**
 * A confirmed v9 message as a read door takes it.
 * @typedef {StoredMessage & {txid: string, height: number, valueSat: number, registeredAt: number}} StoredConfirmedMessage
 */

/**
 * The fields of a signed v9 message.
 * @typedef {Object} SignedEventFields
 * @property {string} type - "fluxappregister" or "fluxappupdate"
 * @property {import('../types.js').StoredSpec} spec
 * @property {number} version - the envelope version
 * @property {string} contentHash - the SHA-256 the owner signed over
 * @property {number} timestamp - milliseconds since epoch
 * @property {boolean|undefined} [extend] - false when absent
 * @property {string} signature
 * @property {string} hash
 * @property {string|null|undefined} [arcaneAttestation] - present for a sealed spec
 * @property {import('@runonflux/flux-spec').ContentManifest|null|undefined} [contentManifest]
 */

/**
 * The fields of a confirmed v9 message.
 * @typedef {SignedEventFields & {txid: string, height: number, valueSat: number, registeredAt: number}} ConfirmedEventFields
 */

/**
 * What a confirmed message makes an app's registration from.
 * @typedef {{spec: import('../types.js').StoredSpec, hash: string, height: number}} RegistrationFields
 */

/**
 * A node's record of where a message entered the network.
 * @typedef {Object} IngressAttestationFields
 * @property {string} hash - the app-message hash it attests to
 * @property {number} observedAt - the ingress node's clock, milliseconds since epoch
 * @property {string} node - the ingress node's public key
 * @property {Awaited<ReturnType<typeof import('../signature/ingressNote.js').sealIngressNote>>} sealed - the
 *   observed source and asserted headers, sealed to a fluxteam key
 * @property {string} signature
 */

export {};

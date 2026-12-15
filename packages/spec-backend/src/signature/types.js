// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * The elliptic-curve arithmetic recovery runs on.
 *
 * `recoverPublicKey(signature, recovery, digest, compressed)` answers the
 * secp256k1 public key that the 64-byte compact signature `r || s` with
 * recovery id `recovery` (0-3) over the 32-byte `digest` recovers to: 33 bytes
 * when `compressed`, 65 otherwise. It throws, or rejects, when the signature
 * recovers to no key. It may answer synchronously or with a promise.
 *
 * A host with a faster implementation (a native binding) passes its own, which
 * must answer exactly as `nobleCurve` does for every input.
 *
 * @typedef {{recoverPublicKey: (signature: Uint8Array, recovery: number,
 *   digest: Uint8Array, compressed: boolean) => (Uint8Array|Promise<Uint8Array>)}} RecoveryCurve
 */

/**
 * How a message signature is recovered: `allowLegacyEncoding` opens the replay door
 * (see `verifySignature`), and `curve` is the arithmetic it runs on.
 * @typedef {{allowLegacyEncoding?: boolean|undefined, curve?: RecoveryCurve|undefined}} RecoveryOptions
 */

/** @typedef {'ingress-note'|'playground-audit'} SealPurpose */

/**
 * A sealed envelope: the recipient key's id, the ephemeral public key, the nonce and
 * the ciphertext, each base64.
 * @typedef {Object} SealedEnvelope
 * @property {1} v - the envelope version
 * @property {'x25519-xchacha20poly1305'} alg
 * @property {string} kid - the recipient key's identifier
 * @property {string} epk - the ephemeral x25519 public key
 * @property {string} n - the nonce
 * @property {string} ct - the ciphertext
 */

/**
 * What an ingress node observed of a submission's source, and what the client
 * asserted about itself.
 * @typedef {Object} IngressNote
 * @property {Readonly<{ip: string, port: number|null}>} observed
 * @property {Readonly<{userAgent: string|null, forwardedFor: string|null}>} asserted
 */

/**
 * The fields an ingress attestation signs.
 * @typedef {Object} IngressAttestFields
 * @property {string} hash - the app-message hash this attests to
 * @property {number} observedAt - ingress node clock (ms epoch)
 * @property {string} node - ingress node public key (the attestor)
 * @property {Partial<SealedEnvelope>|undefined} [sealed] - the sealed note; a field it lacks is signed as null
 */

/**
 * Why a session credential, revocation, instruction or node report is refused: one of REFUSALS.
 * @typedef {'malformed'|'network'|'grant-signature'|'grant-expired'|'grant-lifetime'
 *   |'grant-issued-ahead'|'grant-revoked'|'grant-before-log'|'key'|'request-signature'|'clock'
 *   |'target'|'approval-required'|'approval'|'delegation-refused'|'delegation'|'instruction'
 *   |'instruction-signature'|'instruction-signer'|'report-signature'} RefusalReason
 */

/** @typedef {{ok: false, reason: RefusalReason, message: string}} Refusal */

/**
 * A route a delegation may authorise: the app it acts on, the route's scope and the
 * app's current owner.
 * @typedef {{app: string, scope: string, owner: string}} Delegable
 */

/**
 * What a session verifier knows of its own state.
 * @typedef {Object} SessionVerifyOptions
 * @property {number} now - this node's clock, ms
 * @property {import('@runonflux/flux-spec').SessionNetwork} network
 * @property {string} ownTarget - this node's canonical address, or the service's configured name
 * @property {'header'|'url'|undefined} [form]
 * @property {string[]|undefined} [teamIds] - the flux team's Flux IDs
 * @property {((fluxid: string) => (number|null|Promise<number|null>))|undefined} [revocationCutoff]
 * @property {((owner: string, id: string) => (boolean|Promise<boolean>))|undefined} [isDelegationRevoked]
 * @property {Delegable|null|undefined} [delegable] - for a route a delegation may authorise
 * @property {boolean|undefined} [deferDelegation] - leave a delegation unchecked and return it as
 *   `delegationCredential`, for `verifyDelegation` once the app is known
 * @property {boolean|undefined} [requireApproval] - the route is a team change
 * @property {number|null|undefined} [issuedFrom] - the start of the network's session log, ms: a
 *   grant or delegation issued before it is refused
 * @property {Partial<typeof import('@runonflux/flux-spec').SESSION_LIMITS>|undefined} [limits] - the limits applied, each
 *   at most the protocol's
 * @property {RecoveryCurve|undefined} [curve]
 */

/**
 * What a delegation verifier knows.
 * @typedef {Object} DelegationVerifyOptions
 * @property {number} now - ms
 * @property {import('@runonflux/flux-spec').SessionNetwork} network
 * @property {Delegable} delegable
 * @property {((owner: string, id: string) => (boolean|Promise<boolean>))|undefined} [isDelegationRevoked]
 * @property {number|null|undefined} [issuedFrom] - the start of the network's session log, ms: a
 *   delegation issued before it is refused
 * @property {Partial<typeof import('@runonflux/flux-spec').SESSION_LIMITS>|undefined} [limits] - the limits applied, each
 *   at most the protocol's
 * @property {RecoveryCurve|undefined} [curve]
 */

/**
 * What an app instruction verifier knows.
 * @typedef {Object} InstructionVerifyOptions
 * @property {number} now - this node's clock, ms
 * @property {import('@runonflux/flux-spec').SessionNetwork} network
 * @property {{name: string, registration: string, owner: string}} app - the app the
 *   instruction names, as this node holds it: its name, the hash of its
 *   registration message and its current owner
 * @property {string[]|undefined} [teamIds] - the flux team's Flux IDs
 * @property {((owner: string, id: string) => (boolean|Promise<boolean>))|undefined} [isDelegationRevoked] -
 *   read when `delegationRevokedAt` is not given: a revoked delegation then refuses every date
 * @property {((owner: string, id: string) => (number|null|Promise<number|null>))|undefined} [delegationRevokedAt] -
 *   the `issued` of the revocation of a delegation, ms, or null when it is not revoked
 * @property {number|null|undefined} [issuedFrom] - the start of the session log, ms: a delegation
 *   issued before it is refused; null when the network has no session log
 * @property {boolean|undefined} [catchingUp] - the instruction comes from a peer's log, not
 *   posted or gossiped: a delegate's may be dated before the session window
 * @property {RecoveryCurve|undefined} [curve]
 */

/**
 * What a revocation verifier knows: it applies the protocol's limits, so every node
 * holds the same revocations.
 * `catchingUp`: the revocation comes from a peer's log, not posted or gossiped, so a
 * delegation revocation may be dated before the session window.
 * @typedef {{network: string, now: number, curve?: RecoveryCurve|undefined, catchingUp?: boolean|undefined}} RevocationVerifyOptions
 */

/**
 * What a node report is checked against: the reporting node's public key from
 * the deterministic node list (lowercase hex, compressed or uncompressed), this
 * service's network and clock (ms).
 * @typedef {{publicKey: string, network: string, now: number, curve?: RecoveryCurve|undefined}} NodeReportVerifyOptions
 */

/**
 * A node report, verified: the node, when it signed, the SHA-256 of the body it
 * vouches for, and the key the caller records against a replay.
 * @typedef {{ok: true, node: string, issued: number, contentDigest: Uint8Array,
 *   replayKey: {node: string, nonce: string, issued: number}}} NodeReportAcceptance
 */

/**
 * A delegation, verified.
 * @typedef {{owner: string, id: string, app: string, scope: string[], expires: number}} VerifiedDelegation
 */

/**
 * A delegation a request carries, line and signature, left for `verifyDelegation`.
 * @typedef {{delegation: string, 'delegation-sig': string}} DelegationCredential
 */

/**
 * A request or connection accepted: who made it, under which grant, and the keys the
 * caller records against replay.
 * @typedef {Object} SessionAcceptance
 * @property {true} ok
 * @property {string} fluxid - the caller
 * @property {boolean} team - the caller is a flux team Flux ID
 * @property {import('@runonflux/flux-spec').GrantFields} grant
 * @property {{key: string, nonce: string, issued: number}} replayKey - `issued` in milliseconds
 * @property {Uint8Array|null} [contentDigest] - the signed SHA-256, on a request
 * @property {{fluxid: string, id: string, expires: number}} [approvalKey] - a team approval's
 *   replay key, on a team change
 * @property {VerifiedDelegation} [delegation]
 * @property {DelegationCredential} [delegationCredential] - under `deferDelegation`
 */

/**
 * An app instruction accepted.
 * @typedef {Object} InstructionAcceptance
 * @property {true} ok
 * @property {string} signer
 * @property {'owner'|'team'|'delegate'} role
 * @property {string} app
 * @property {string} registration
 * @property {string|null} component - null for the whole app
 * @property {import('@runonflux/flux-spec').AppChange} change
 * @property {boolean} force
 * @property {number} date
 * @property {VerifiedDelegation} [delegation] - a delegate's
 */

export {};

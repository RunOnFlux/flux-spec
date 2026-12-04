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
 * @property {Partial<SealedEnvelope>} [sealed] - the sealed note; a field it lacks is signed as null
 */

/**
 * Why a session credential, revocation or instruction is refused: one of REFUSALS.
 * @typedef {'malformed'|'network'|'grant-signature'|'grant-expired'|'grant-lifetime'
 *   |'grant-issued-ahead'|'grant-revoked'|'grant-before-log'|'key'|'request-signature'|'clock'
 *   |'target'|'approval-required'|'approval'|'delegation-refused'|'delegation'|'instruction'
 *   |'instruction-signature'|'instruction-signer'} RefusalReason
 */

/** @typedef {{ok: false, reason: RefusalReason, message: string}} Refusal */

/**
 * A grant line's fields.
 * @typedef {{network: import('@runonflux/flux-spec').SessionNetwork, fluxid: string, key: string, issued: number, expires: number}} GrantFields
 */

/**
 * A grant revocation line's fields.
 * @typedef {{network: import('@runonflux/flux-spec').SessionNetwork, fluxid: string, before: number}} GrantRevokeFields
 */

/**
 * A team approval line's fields.
 * @typedef {{network: import('@runonflux/flux-spec').SessionNetwork, fluxid: string, key: string, id: string, request: string,
 *   digest?: string, targets: number, root: string, issued: number, expires: number}} TeamApprovalFields
 */

/**
 * A delegation line's fields; `scope` is the comma-separated scopes.
 * @typedef {{network: import('@runonflux/flux-spec').SessionNetwork, fluxid: string, to: string, app: string, scope: string,
 *   id: string, issued: number, expires: number}} DelegationFields
 */

/**
 * A delegation revocation line's fields.
 * @typedef {{network: import('@runonflux/flux-spec').SessionNetwork, fluxid: string, id: string, expires: number}} DelegationRevokeFields
 */

/**
 * A socket connect line's fields.
 * @typedef {{target: string, namespace: string, created: number, nonce: string}} SocketFields
 */

/**
 * An app instruction line's fields.
 * @typedef {{network: import('@runonflux/flux-spec').SessionNetwork, fluxid: string, app: string, registration: string,
 *   component?: string, change: import('@runonflux/flux-spec').AppChange, force?: true, date: number}} AppInstructionFields
 */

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
 * @property {'header'|'url'} [form]
 * @property {string[]} [teamIds] - the flux team's Flux IDs
 * @property {(fluxid: string) => (number|null|Promise<number|null>)} [revocationCutoff]
 * @property {(owner: string, id: string) => (boolean|Promise<boolean>)} [isDelegationRevoked]
 * @property {Delegable|null} [delegable] - for a route a delegation may authorise
 * @property {boolean} [deferDelegation] - leave a delegation unchecked and return it as
 *   `delegationCredential`, for `verifyDelegation` once the app is known
 * @property {boolean} [requireApproval] - the route is a team change
 * @property {number|null} [issuedFrom] - the start of the network's session log, ms: a
 *   grant or delegation issued before it is refused
 * @property {Partial<typeof import('@runonflux/flux-spec').SESSION_LIMITS>} [limits] - the limits applied, each
 *   at most the protocol's
 * @property {RecoveryCurve} [curve]
 */

/**
 * What a delegation verifier knows.
 * @typedef {Object} DelegationVerifyOptions
 * @property {number} now - ms
 * @property {import('@runonflux/flux-spec').SessionNetwork} network
 * @property {Delegable} delegable
 * @property {(owner: string, id: string) => (boolean|Promise<boolean>)} [isDelegationRevoked]
 * @property {number|null} [issuedFrom] - the start of the network's session log, ms: a
 *   delegation issued before it is refused
 * @property {Partial<typeof import('@runonflux/flux-spec').SESSION_LIMITS>} [limits] - the limits applied, each
 *   at most the protocol's
 * @property {RecoveryCurve} [curve]
 */

/**
 * What an app instruction verifier knows.
 * @typedef {Object} InstructionVerifyOptions
 * @property {number} now - this node's clock, ms
 * @property {import('@runonflux/flux-spec').SessionNetwork} network
 * @property {{name: string, registration: string, owner: string}} app - the app the
 *   instruction names, as this node holds it: its name, the hash of its
 *   registration message and its current owner
 * @property {string[]} [teamIds] - the flux team's Flux IDs
 * @property {(owner: string, id: string) => (boolean|Promise<boolean>)} [isDelegationRevoked]
 * @property {number|null} [issuedFrom] - the start of the session log, ms: a delegation
 *   issued before it is refused; null when the network has no session log
 * @property {RecoveryCurve} [curve]
 */

/**
 * What a revocation verifier knows: it applies the protocol's limits, so every node
 * holds the same revocations.
 * @typedef {{network: string, now: number, curve?: RecoveryCurve}} RevocationVerifyOptions
 */

/**
 * A delegation, verified.
 * @typedef {{owner: string, id: string, app: string, scope: string[], expires: number}} VerifiedDelegation
 */

/**
 * A delegation a request carries, left for `verifyDelegation`.
 * @typedef {{delegation: string|undefined, 'delegation-sig': string|undefined}} DelegationCredential
 */

/**
 * A request or connection accepted: who made it, under which grant, and the keys the
 * caller records against replay.
 * @typedef {Object} SessionAcceptance
 * @property {true} ok
 * @property {string} fluxid - the caller
 * @property {boolean} team - the caller is a flux team Flux ID
 * @property {GrantFields} grant
 * @property {{key: string, nonce: string, created: number}} replayKey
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

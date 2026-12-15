// The types the `/testing` entry hands out, declared here so the entry re-exports
// them whole and a consumer can name them.

/**
 * A v9 sealed payload: ciphertext, nonce and tag apart, each base64.
 * @typedef {{algorithm: 'AES-256-GCM', ciphertext: string, nonce: string, tag: string}} SealedPayload
 */

/**
 * A transport key as a node offers it for an app and owner: base64 key and attestation,
 * the timestamp in unix seconds.
 * @typedef {{publicKey: string, timestamp: number, attestation: string}} TransportKeyOffer
 */

/**
 * A request a vector presents to a node: the body, when there is one, as hex.
 * @typedef {object} VectorRequest
 * @property {string} method
 * @property {string} target - path and query, as sent
 * @property {Partial<import('../types.js').SessionRequestHeaders>} headers - by lowercase name
 * @property {string} [body]
 */

/**
 * What a node knows beside the request when it judges one.
 * @typedef {object} VectorOptions
 * @property {boolean} [requireApproval] - the route is a team change
 * @property {DelegableRoute} [delegable] - the route can be delegated
 * @property {Record<string, number>} [revocationCutoffs] - the latest grant revocation, by Flux ID
 * @property {Array<[string, string]>} [revokedDelegations] - revoked delegations as [owner, id]
 */

/**
 * A route a delegate may use: the app, the scope it needs and the app's owner.
 * @typedef {{app: string, scope: import('@runonflux/flux-spec').DelegationScope, owner: string}} DelegableRoute
 */

/**
 * The key a node's replay table holds an accepted request under.
 * @typedef {{key: string, nonce: string, issued: number}} ReplayKey
 */

/**
 * A delegation as a node reads it.
 * @typedef {{owner: string, id: string, app: string, scope: import('@runonflux/flux-spec').DelegationScope[], expires: number}} VectorDelegation
 */

/**
 * A refusal and its reason.
 * @typedef {{ok: false, reason: string}} Refused
 */

/**
 * A request a node accepts or refuses.
 * @typedef {object} RequestVector
 * @property {string} name
 * @property {'header' | 'url'} form
 * @property {VectorRequest} request
 * @property {VectorOptions} options
 * @property {{ok: true, fluxid: string, replayKey: ReplayKey, approvalKey?: {fluxid: string, id: string, expires: number},
 *   delegation?: VectorDelegation} | Refused} expect
 * @property {string} [signatureBase] - the signature base the request was signed over
 */

/**
 * An accepted request presented again: the caller's replay table refuses it.
 * @typedef {object} ReplayVector
 * @property {string} name
 * @property {string} first - the name of the accepted vector whose key it repeats
 * @property {VectorRequest} request
 * @property {'header' | 'url'} form
 * @property {VectorOptions} options
 * @property {'replayKey' | 'approvalKey'} key - the key it repeats
 */

/**
 * A socket connection a node accepts or refuses.
 * @typedef {object} SocketVector
 * @property {string} name
 * @property {string} namespace
 * @property {import('@runonflux/flux-spec').SocketAuth} auth
 * @property {VectorOptions} options
 * @property {{ok: true, fluxid: string, replayKey: ReplayKey} | Refused} expect
 */

/**
 * A grant or delegation revocation a node accepts or refuses.
 * @typedef {object} RevocationVector
 * @property {string} name
 * @property {'grant' | 'delegation'} kind
 * @property {string} line
 * @property {string} sig
 * @property {boolean} [catchingUp] - the revocation comes from a peer's log
 * @property {{ok: true, fluxid: string, before: number}
 *   | {ok: true, owner: string, id: string, issued: number, expires: number} | Refused} expect
 */

/**
 * An app instruction a node accepts or refuses.
 * @typedef {object} InstructionVector
 * @property {string} name
 * @property {import('@runonflux/flux-spec').SignedAppInstruction} instruction
 * @property {{app: {name: string, registration: string, owner: string},
 *   revokedDelegations?: Array<[string, string] | [string, string, number]>, issuedFrom?: number,
 *   catchingUp?: boolean}} options - the app as the node holds it, and what it knows beside the
 *   instruction: each revoked delegation by owner and id, with its revocation's date when known,
 *   and whether the instruction comes from a peer's log
 * @property {{ok: true, signer: string, app: string, registration: string, component: string | null,
 *   change: import('@runonflux/flux-spec').AppChange, force: boolean, date: number, role: 'owner' | 'team' | 'delegate',
 *   delegation?: VectorDelegation} | Refused} expect
 */

/**
 * A node report, the reporting node's public key from the node list, and the verdict.
 * @typedef {object} NodeReportVector
 * @property {string} name
 * @property {string} line
 * @property {string} sig
 * @property {string} publicKey - lowercase hex, compressed or uncompressed
 * @property {{ok: true, node: string, issued: number, nonce: string, digest: string} | Refused} expect -
 *   on acceptance `digest` is the Content-Digest the line names
 */

/**
 * The session grant test vector file.
 * @typedef {object} SessionGrantVectors
 * @property {string} $comment
 * @property {{now: number, network: import('@runonflux/flux-spec').SessionNetwork, ownTarget: string, teamIds: string[],
 *   emptyContentDigest: string}} context
 * @property {{wallets: Record<string, {kind: 'btc' | 'eth', privateKey: string, address: string}>,
 *   session: Record<string, {alg: import('../types.js').SessionAlg, secretKey: string, key: string, keyid: string}>}} keys -
 *   every key as hex, by name
 * @property {RequestVector[]} accept
 * @property {RequestVector[]} refuse
 * @property {ReplayVector[]} replays
 * @property {SocketVector[]} sockets
 * @property {RevocationVector[]} revocations
 * @property {InstructionVector[]} instructions
 * @property {NodeReportVector[]} nodeReports
 */

export {};

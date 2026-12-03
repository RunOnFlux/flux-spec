// The types this package's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A v8 enterprise blob: the wrapped key, nonce, ciphertext and tag in one base64
 * string, the one opaque field a v8 spec stores.
 * @typedef {{algorithm: 'AES-256-GCM', ciphertext: string}} EnterpriseBlob
 */

/**
 * A recipient key pair for a sealed box.
 * @typedef {{publicKey: Uint8Array, privateKey: Uint8Array}} SealKeypair
 */

/**
 * A sealed box: the ephemeral public key, the nonce and the ciphertext with its tag.
 * @typedef {{epk: Uint8Array, n: Uint8Array, ct: Uint8Array}} SealedBox
 */

/**
 * What a transport seal to a verified recipient's key takes.
 * @typedef {object} TransportSealArgs
 * @property {Uint8Array} plaintext
 * @property {Uint8Array} aad
 * @property {Uint8Array} publicKey - the recipient's 32-byte X25519 key
 * @property {string} info - the HPKE `info`: TRANSPORT_INFO or SPEC_VIEW_INFO
 */

/**
 * The private key a WIF carries, and whether its address is of the compressed
 * public key.
 * @typedef {{privateKey: Uint8Array, compressed: boolean}} WifPrivateKey
 */

/**
 * A Flux ID's wallet key, signing Bitcoin messages.
 * @typedef {{kind: 'btc', privateKey: Uint8Array, compressed?: boolean}} BtcWallet
 */

/**
 * An Ethereum wallet key, signing with `personal_sign`.
 * @typedef {{kind: 'eth', privateKey: Uint8Array}} EthWallet
 */

/**
 * A wallet key a line is signed with.
 * @typedef {BtcWallet | EthWallet} Wallet
 */

/**
 * A wallet built from a WIF private key, with the Flux ID it signs as.
 * @typedef {{kind: 'btc', privateKey: Uint8Array, compressed: boolean, address: string}} WifWallet
 */

/**
 * A session key's signature algorithm, as a request's signature parameters name it.
 * @typedef {'ed25519' | 'ecdsa-p256-sha256'} SessionAlg
 */

/**
 * A session key K as a signer.
 * @typedef {object} SessionSigner
 * @property {SessionAlg} alg
 * @property {string} key - the base64url canonical JWK a request carries
 * @property {string} keyid - the key's thumbprint
 * @property {Uint8Array} publicKey - Ed25519: 32 bytes; P-256: the 65-byte uncompressed point
 * @property {(bytes: Uint8Array) => Promise<Uint8Array>} sign - K's 64-byte signature over the bytes
 */

/**
 * A network a line names.
 * @typedef {'mainnet' | 'testnet' | 'labnet'} Network
 */

/**
 * A delegation scope.
 * @typedef {'view' | 'control' | 'files' | 'console'} DelegationScope
 */

/**
 * What an app instruction changes.
 * @typedef {'running' | 'stopped' | 'restart' | 'bounce' | 'redeploy' | 'reinstall' | 'remove'} AppChange
 */

/**
 * A grant line and the wallet's signature over it.
 * @typedef {{grant: string, sig: string}} GrantCredential
 */

/**
 * A delegation line and the owner's signature over it, sent beside a delegate's request.
 * @typedef {{delegation: string, 'delegation-sig': string}} DelegationCredential
 */

/**
 * What an approval adds to the request sent to one node.
 * @typedef {{approval: string, 'approval-sig': string, proof: string}} ApprovalCredential
 */

/**
 * A request's session headers, by lowercase name.
 * @typedef {{'flux-target': string, 'content-digest': string, 'signature-input': string,
 *   signature: string, authorization: string}} SessionRequestHeaders
 */

/**
 * The socket.io handshake `auth` payload: the grant, K as a request's `Authorization`
 * carries it, any delegation, and the socket line with K's signature over it as unpadded
 * base64url.
 * @typedef {{grant: string, sig: string, key: string, delegation?: string, 'delegation-sig'?: string,
 *   connect: string, 'connect-sig': string}} SocketAuth
 */

/**
 * A grant line to sign, and the times it names.
 * @typedef {{line: string, issued: number, expires: number}} GrantLine
 */

/**
 * A delegation line to sign, its id and its expiry.
 * @typedef {{line: string, id: string, expires: number}} DelegationLine
 */

/**
 * A team approval line to sign, and each node's encoded inclusion proof by canonical address.
 * @typedef {{line: string, id: string, expires: number, proofs: Map<string, string>}} ApprovalLine
 */

export {};

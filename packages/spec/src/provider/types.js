// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * An encrypted payload as a provider seals it; `algorithm` names how.
 * @typedef {{algorithm: string, ciphertext: string, nonce?: string, tag?: string}} EncryptedPayload
 */

export {};

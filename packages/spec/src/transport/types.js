// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * What a network attestation vouches for.
 * @typedef {{publicKey: Uint8Array, appName: string, fluxID: string, timestamp: number}} AttestedTransportKeyFields
 */

/**
 * What an owner's viewer-key signature vouches for.
 * @typedef {{publicKey: Uint8Array, appName: string, owner: string, timestamp: number}} OwnerAuthorizedViewerKeyFields
 */

export {};

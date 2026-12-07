/**
 * `@runonflux/flux-spec-crypto/testing` — providers for testing AGAINST the
 * flux-spec family, never for production use.
 *
 * Consumers need real sealed specs to test with — a sealed SealedSpecV9, an
 * OpenedSpec — and the only way to build one is to seal it, which needs a
 * CryptoProvider. Production providers need a node, so a unit test cannot use
 * one.
 *
 * Kept off the main entry so nothing here is reachable by importing
 * `@runonflux/flux-spec-crypto`, and named so a production import reads wrong on
 * sight.
 */
export { InsecureTestCryptoProvider } from './InsecureTestCryptoProvider.js';
export { InsecureLegacyTestCryptoProvider } from './InsecureLegacyTestCryptoProvider.js';
export { TestTransportNode } from './TestTransportNode.js';
export { buildSessionGrantVectors } from './sessionGrantVectors.js';
export * from './types.js';

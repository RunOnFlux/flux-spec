/**
 * `@runonflux/flux-spec-backend/testing` — helpers for testing AGAINST this
 * library, never for production use.
 *
 * Kept off the main entry so nothing here is reachable by importing
 * `@runonflux/flux-spec-backend`. The providers that seal real test specs are in
 * `@runonflux/flux-spec-crypto/testing`.
 *
 * `specTransitions` takes a corpus of permanent messages as input, which a suite
 * or an analysis holds and a node does not.
 *
 * `TestNodeKey` signs as a node does, so a test can build a record a verifier
 * genuinely accepts rather than reimplementing the signed-message digest.
 *
 * `InMemoryStorageProvider` answers the StorageProvider port from memory, by
 * the same `queryMatches` that defines the port's queries.
 *
 * `LEGACY_RULE_ROWS` and `LEGACY_RULE_DIVERGENCES` are the v1-v8 validation
 * rules as data, for comparing another implementation's verdicts with this
 * library's.
 */
export { specTransitions } from './specTransitions.js';
export { TestNodeKey } from './TestNodeKey.js';
export { InMemoryStorageProvider } from './InMemoryStorageProvider.js';
export { LEGACY_RULE_ROWS, LEGACY_RULE_DIVERGENCES } from './legacyRules.js';
export * from './types.js';

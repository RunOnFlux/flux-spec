/**
 * A spec as the network stores it: cleartext, or sealed by its owner.
 * @typedef {import('./spec/LegacySpecBase.js').LegacySpecBase | import('@runonflux/flux-spec').FluxAppSpecV9
 *   | import('./domain/SealedSpecV8.js').SealedSpecV8 | import('@runonflux/flux-spec').SealedSpecV9} StoredSpec
 */

/**
 * A v1-v8 spec as the network stores it: cleartext, or sealed by its owner.
 * @typedef {import('./spec/LegacySpecBase.js').LegacySpecBase | import('./domain/SealedSpecV8.js').SealedSpecV8} StoredLegacySpec
 */

export {};

export * from './component/types.js';
export * from './conversion/types.js';
export * from './signature/types.js';
export * from './spec/types.js';
export * from './event/types.js';
export * from './decision/types.js';
export * from './provider/types.js';
export * from './domain/types.js';

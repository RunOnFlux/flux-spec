/**
 * A spec as the network stores it: cleartext, or sealed by its owner.
 * @typedef {import('./spec/LegacySpecBase.js').LegacySpecBase | import('@runonflux/flux-spec').FluxAppSpecV9
 *   | import('./domain/SealedSpecV8.js').SealedSpecV8 | import('@runonflux/flux-spec').SealedSpecV9} StoredSpec
 */

/**
 * A v1-v8 spec as the network stores it: cleartext, or sealed by its owner.
 * @typedef {import('./spec/LegacySpecBase.js').LegacySpecBase | import('./domain/SealedSpecV8.js').SealedSpecV8} StoredLegacySpec
 */

/**
 * A v1-v8 spec class.
 * @typedef {typeof import('./spec/FluxAppSpecV1.js').FluxAppSpecV1 | typeof import('./spec/FluxAppSpecV2.js').FluxAppSpecV2
 *   | typeof import('./spec/FluxAppSpecV3.js').FluxAppSpecV3 | typeof import('./spec/FluxAppSpecV4.js').FluxAppSpecV4
 *   | typeof import('./spec/FluxAppSpecV5.js').FluxAppSpecV5 | typeof import('./spec/FluxAppSpecV6.js').FluxAppSpecV6
 *   | typeof import('./spec/FluxAppSpecV7.js').FluxAppSpecV7 | typeof import('./spec/FluxAppSpecV8.js').FluxAppSpecV8} LegacySpecClass
 */

/**
 * A spec version's class, v1-v9.
 * @typedef {LegacySpecClass | typeof import('@runonflux/flux-spec').FluxAppSpecV9} SpecVersionClass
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

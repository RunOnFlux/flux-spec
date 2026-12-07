import { FluxAppSpecV9 } from '@runonflux/flux-spec';
import { FluxAppSpecV1 } from './FluxAppSpecV1.js';
import { FluxAppSpecV2 } from './FluxAppSpecV2.js';
import { FluxAppSpecV3 } from './FluxAppSpecV3.js';
import { FluxAppSpecV4 } from './FluxAppSpecV4.js';
import { FluxAppSpecV5 } from './FluxAppSpecV5.js';
import { FluxAppSpecV6 } from './FluxAppSpecV6.js';
import { FluxAppSpecV7 } from './FluxAppSpecV7.js';
import { FluxAppSpecV8 } from './FluxAppSpecV8.js';

/** @import { AppSpecClass } from '@runonflux/flux-spec' */

/**
 * A v1-v8 spec class.
 * @typedef {typeof FluxAppSpecV1 | typeof FluxAppSpecV2 | typeof FluxAppSpecV3 | typeof FluxAppSpecV4
 *   | typeof FluxAppSpecV5 | typeof FluxAppSpecV6 | typeof FluxAppSpecV7 | typeof FluxAppSpecV8} LegacySpecClass
 */

/** @type {ReadonlyMap<number, LegacySpecClass>} */
const LEGACY_CLASSES = new Map([
  FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4, FluxAppSpecV5,
  FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8,
].map((VersionClass) => {
  /** @type {[number, LegacySpecClass]} */
  const entry = [VersionClass.specVersion, VersionClass];
  return entry;
}));

/** @type {Array<[number, LegacySpecClass|typeof FluxAppSpecV9]>} */
const VERSION_ENTRIES = [...LEGACY_CLASSES, [FluxAppSpecV9.specVersion, FluxAppSpecV9]];
/** @type {ReadonlyMap<number, LegacySpecClass|typeof FluxAppSpecV9>} */
const VERSION_CLASSES = new Map(VERSION_ENTRIES);

/**
 * The v1-v8 class that reads a document of this version.
 *
 * @param {unknown} version - any value; one no v1-v8 class reads answers undefined
 * @returns {LegacySpecClass|undefined}
 */
export function legacyVersionClassFor(version) {
  return typeof version === 'number' ? LEGACY_CLASSES.get(version) : undefined;
}

/**
 * The class of a spec version, for its doors and statics: v1-v9.
 *
 * @param {unknown} version - any value; one that is not a spec version answers undefined
 * @returns {LegacySpecClass|typeof FluxAppSpecV9|undefined}
 */
export function versionClassFor(version) {
  return typeof version === 'number' ? VERSION_CLASSES.get(version) : undefined;
}

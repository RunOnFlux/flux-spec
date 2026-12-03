// The types the `./testing` entry hands out, declared here so that entry
// re-exports them whole and a consumer can name them.

/**
 * A permanent app message as `specTransitions` reads it: its spec, under either
 * field name, its chain position and its signed timestamp in ms.
 * @typedef {object} PermanentAppMessage
 * @property {import('@runonflux/flux-spec').SpecDocument} [appSpecifications]
 * @property {import('@runonflux/flux-spec').SpecDocument} [zelAppSpecifications]
 * @property {number} height
 * @property {number} [timestamp]
 * @property {string} hash
 */

/**
 * A spec as it stood at one message: the message's height, the spec's `expire`
 * (null for a version without one) and its version.
 * @typedef {{height: number, expire: ?number, version: number}} SpecState
 */

/**
 * One app message replacing the spec current before it.
 * @typedef {{name: string, from: SpecState, to: SpecState}} SpecTransition
 */

/**
 * A verdict on a v1-v8 document.
 * @typedef {'accept'|'refuse'} LegacyVerdict
 */

/**
 * A library door a v1-v8 document enters by.
 * @typedef {'deserialize'|'fromSubmission'} LegacyDoor
 */

/**
 * One v1-v8 validation rule as data (the legacyRules module describes each field).
 * @typedef {object} LegacyRuleRow
 * @property {string} rule
 * @property {LegacyVerdict} expect
 * @property {(version: number) => boolean} [versions]
 * @property {number[]} [heights]
 * @property {(document: import('@runonflux/flux-spec').SpecDocument) => (boolean|void)} mutate - false when
 *   the document cannot carry the mutation
 * @property {(document: import('@runonflux/flux-spec').SpecDocument) => import('@runonflux/flux-spec').SpecDocument} [oracleView]
 * @property {{isPrivate: boolean}} [context]
 */

/**
 * Where the library answers a legacy rule differently from the network on purpose.
 * @typedef {object} LegacyRuleDivergence
 * @property {string} rule
 * @property {(version: number) => boolean} [versions]
 * @property {LegacyDoor[]} doors
 * @property {boolean} libraryRefuses
 * @property {string} why
 */

export {};

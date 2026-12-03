/**
 * A spec of any version flux-spec holds: cleartext, or the opened form of a private one.
 * @typedef {import('./spec/FluxAppSpecBase.js').FluxAppSpecBase | import('./spec/OpenedSpec.js').OpenedSpec} AppSpec
 */

/**
 * A component of any spec version.
 * @typedef {import('./component/AppComponentBase.js').AppComponentBase} AppComponent
 */

/** @typedef {import('./resourceTotals.js').ResourceTotals} ResourceTotals */

/** @typedef {import('./featureSummary.js').FeatureSummary} FeatureSummary */

/**
 * One step of a validation error's path: an object key, or an array index.
 * @typedef {string | number} PathSegment
 */

/**
 * A validation failure as a thrower writes it (the contract is in errorEntry.js).
 * @typedef {object} ErrorEntryInput
 * @property {PathSegment[]} path - where it failed
 * @property {string} code - which rule failed, a code from CODES
 * @property {string} message - prose derived from the code; not contract
 * @property {object} [meta] - every runtime value the message interpolates, by name
 * @property {unknown} [value] - the offending input; withheld unless a scalar
 * @property {boolean} [redacted] - the value is a credential and is withheld
 */

/**
 * A validation failure as ValidationError and CanonicalInvariantError carry it.
 * @typedef {object} ErrorEntry
 * @property {PathSegment[]} path - where it failed
 * @property {string} field - `path` rendered as property-access notation
 * @property {string} code - which rule failed, a code from CODES
 * @property {string} message - prose derived from the code; not contract
 * @property {Record<string, unknown>} [meta] - every runtime value the message interpolates
 * @property {string | number | boolean | null} [value] - the offending scalar, where echoing it is safe
 * @property {true} [redacted] - a value existed and is withheld
 */

/**
 * The class of one spec version, as FluxAppSpecBase.getVersionClass answers it.
 * @typedef {typeof import('./spec/FluxAppSpecBase.js').FluxAppSpecBase} AppSpecClass
 */

/**
 * An unsigned app message, of either envelope version: the text its owner signs,
 * what a node verifies before it is signed, and the message a node takes with the
 * owner's signature.
 * @typedef {object} AppMessage
 * @property {string} type - "fluxappregister" or "fluxappupdate"
 * @property {number} version - the envelope version
 * @property {number} timestamp - milliseconds since epoch
 * @property {string} signaturePayload
 * @property {() => Record<string, unknown>} verifyRequest - the body a node's verify route
 *   takes: the envelope fields and the spec for version 2, the canonical spec for version 1
 * @property {(signature: string) => Record<string, unknown>} submission - the body a node's
 *   register or update door takes
 */

/** @typedef {import('./spec/FluxAppSpecBase.js').SpecBlob} SpecBlob */
/** @typedef {import('./spec/FluxAppSpecBase.js').DependencyEdge} DependencyEdge */
/** @typedef {import('./spec/FluxAppSpecBase.js').UpgradeOptions} UpgradeOptions */
/** @typedef {import('./spec/FluxAppSpecBase.js').UpgradeResult} UpgradeResult */
/** @typedef {import('./spec/FluxAppSpecBase.js').MessageFields} MessageFields */
/** @typedef {import('./spec/FluxAppSpecBase.js').MessageSeal} MessageSeal */
/** @typedef {import('./spec/FluxAppSpecBase.js').MessageBuilder} MessageBuilder */
/** @typedef {import('./spec/privateSubmission.js').ValidationContext} ValidationContext */
/** @typedef {import('./spec/SpecDraft.js').UnresolvedRegion} UnresolvedRegion */

export {};

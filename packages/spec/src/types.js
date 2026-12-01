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
 * The class of one spec version, as FluxAppSpecBase.getVersionClass answers it.
 * @typedef {typeof import('./spec/FluxAppSpecBase.js').FluxAppSpecBase} AppSpecClass
 */

/**
 * An unsigned app message, of either envelope version: the text its owner signs,
 * what a node verifies before it is signed, and the message a node takes with the
 * owner's signature.
 * @typedef {Object} AppMessage
 * @property {string} type - "fluxappregister" or "fluxappupdate"
 * @property {number} version - the envelope version
 * @property {number} timestamp - milliseconds since epoch
 * @property {string} signaturePayload
 * @property {() => Object} verifyRequest
 * @property {(signature: string) => Object} submission
 */

export {};

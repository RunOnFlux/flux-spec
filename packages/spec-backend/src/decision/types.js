// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * The moment a message is priced at: its signed time in seconds, and the height
 * of the block that confirms its payment. A v1-v8 regime reads the height alone.
 * @typedef {{time: number, height: number}} PriceMoment
 */

/**
 * The event a stored message parses to.
 * @typedef {import('../event/ConfirmedAppEvent.js').ConfirmedAppEvent
 *   | import('../event/ConfirmedAppEventLegacy.js').ConfirmedAppEventLegacy} DecisionEvent
 */

/**
 * A node's payment record for a message, as the app messages hold it: its value
 * as `valueSat`, and its block time falling back to the message's `registeredAt`.
 * @typedef {{txid: string, height: number, txIndex: number, valueSat: number,
 *   blockTime: ?number, voided?: boolean}} DecisionPaymentRecord
 */

/**
 * A stored message with everything the rule reads of it.
 * @typedef {object} DecisionEntry
 * @property {string} hash
 * @property {'registration'|'update'} type
 * @property {number} timestamp - the signed timestamp
 * @property {DecisionPaymentRecord} record - this node's payment record
 * @property {?import('../types.js').StoredSpec} spec - the parsed spec; null when it does not parse
 * @property {?DecisionEvent} event - the parsed event; null when the spec does not parse
 * @property {?string} contentHash - a v2 message's content hash
 * @property {string[]} signers - every address its signature recovers to
 * @property {?import('../domain/AppDecision.js').AppDecision} decision - its decision, once made
 */

/**
 * A sealed v7 field's earlier uses, as v7SecretsRefusal and v7RepoauthRefusal read them.
 * @typedef {(record: DecisionPaymentRecord) => Promise<import('@runonflux/flux-spec').SealedFieldUse[]>} SealedUsesBefore
 */

/**
 * An applied update to an app, stamped with its confirming block's time in ms:
 * what the free-update limit counts.
 * @typedef {{type: 'fluxappupdate', timestamp: number}} RecentUpdate
 */

/**
 * The node's chain state, as the rule asks it.
 * @typedef {object} DecisionChain
 * @property {(version: number) => (number|undefined)} activationHeight - the
 *   height a spec version is accepted from; undefined for a version never accepted.
 *   Version 9's is the height every v9 rule starts at
 * @property {(spec: import('../types.js').StoredSpec, at: PriceMoment) => Promise<bigint>} registrationFee - 0n
 *   when no price is in force
 * @property {(spec: import('../types.js').StoredSpec, at: PriceMoment) => Promise<boolean>} pricedAt - whether
 *   the spec's pricing regime has a price at the moment
 * @property {(spec: import('../types.js').StoredSpec, prevSpec: import('../types.js').StoredSpec,
 *   ctx: {at: PriceMoment, prevAt: PriceMoment, prevRegisteredAt: ?number, extend: boolean,
 *   recentEvents: () => Promise<RecentUpdate[]>})
 *   => Promise<bigint|null>} updateFee - priced at `at`, crediting the term the
 *   predecessor holds — it started at `prevRegisteredAt` and was bought at
 *   `prevAt`; null when the update is refused as a free one with the free
 *   allowance spent; a renewal (`extend`) is never free
 * @property {(spec: import('../types.js').StoredSpec, height: number) => Promise<?string>} entitlementRefusal -
 *   why the owner may not use the spec's features, or null
 * @property {(event: DecisionEvent, height: number) => string[]} updateSignersAt - who
 *   may sign an update besides the owner
 * @property {(height: number) => string[]} renewalSignersAt - who may sign a renewal
 * @property {SealedUsesBefore} historicalV7SecretsBefore - the v7 secrets mined
 *   before a payment record
 * @property {SealedUsesBefore} historicalV7RepoauthBefore - the v7 repository
 *   credentials mined before a payment record
 * @property {(entry: DecisionEntry) => Promise<number>} blockTime - the entry's
 *   confirming block time
 * @property {(height: number) => Promise<number>} blockTimeAtHeight
 */

/**
 * What `decideName` answers: the decisions made, in order, and the message the
 * walk stopped before with what a rule threw there, a value of any shape.
 * @typedef {{decisions: import('../domain/AppDecision.js').AppDecision[],
 *   blocked: ?{hash: string, error: unknown}}} DecideNameResult
 */

/**
 * What a v9 update reads of the message it replaces (see `replacedMessage`).
 * @typedef {{prevAt: PriceMoment, prevRegisteredAt: number, signAfter: number}} ReplacedMessage
 */

export {};

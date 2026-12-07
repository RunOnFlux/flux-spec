// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A price-message field name: a commodity rate, a floor, the priced period, or a
 * feature fee.
 * @typedef {'cpuRate'|'memoryRate'|'storageRate'|'stdPortRate'|'premPortRate'|'staticIpRate'
 *   |'minPrice'|'minPriceFluxSats'|'standardPeriodSeconds'
 *   |import('../features/types.js').FeatureFeeTagName} PriceFieldName
 */

/**
 * Price-message values by field name. A name that is absent was not set, which
 * is not the same as zero.
 * @typedef {{[name in PriceFieldName]?: number}} PriceFields
 */

/**
 * A price-modifier-message field name.
 * @typedef {'durationBucket1MinSeconds'|'durationBucket1DiscountBp'
 *   |'durationBucket2MinSeconds'|'durationBucket2DiscountBp'
 *   |'durationBucket3MinSeconds'|'durationBucket3DiscountBp'
 *   |'fiatMarkupBp'|'updateDiscountBp'
 *   |'instanceTier1Breakpoint'|'instanceTier1SurchargeBp'
 *   |'instanceTier2Breakpoint'|'instanceTier2SurchargeBp'
 *   |'instanceTier3Breakpoint'|'instanceTier3SurchargeBp'} ModifierFieldName
 */

/**
 * Price-modifier values by field name; an absent name was not set.
 * @typedef {{[name in ModifierFieldName]?: number}} ModifierFields
 */

/**
 * The moment a price is asked at: a block's time and height.
 * @typedef {object} PriceMoment
 * @property {number} time - seconds
 * @property {number} height
 */

/**
 * Where a message sits in the chain: its block, and its transaction's index in
 * that block.
 * @typedef {object} ChainPosition
 * @property {number} chainHeight
 * @property {number} txIndex
 */

/**
 * Parsed representation of a price message.
 *
 * @typedef {object} ParsedPriceMessage
 * @property {PriceFields} fields
 *   Known fields keyed by canonical name. Missing names mean the message
 *   did not set that field — not that the field is zero. Callers resolving
 *   a full rate table must merge across messages in fork history.
 * @property {Map<number, number>} unknown
 *   Tag numbers that weren't in TAG_BY_NAME, preserved for forward
 *   compatibility and debugging. Usually empty.
 * @property {number} bytesConsumed
 *   Total number of input bytes read, including the version byte. Useful
 *   for validating that no trailing garbage followed the message.
 */

/**
 * Parsed representation of a price modifier message.
 *
 * @typedef {object} ParsedPriceModifierMessage
 * @property {ModifierFields} fields
 * @property {Map<number, number>} unknown - varint tags this version does not name
 * @property {number} bytesConsumed
 */

/**
 * Parsed representation of a rate message.
 *
 * @typedef {object} ParsedRateMessage
 * @property {number} timestamp
 *   Unix timestamp (seconds) the oracle embedded in the message. Not
 *   the block timestamp — the oracle's view of when it was signing.
 *   Useful for detecting replay / stale-state-by-omission.
 * @property {number} fluxUsdPriceE4
 *   FLUX price in USD, scaled by 10000. E.g., 577 means 1 FLUX = $0.0577.
 *   Integer, always in [0, 2^32 - 1].
 * @property {number} bytesConsumed
 *   Always 9. Exposed for caller symmetry with variable-length parsers.
 */

/**
 * A role byte: a value of OracleKeyMessage.ROLE.
 * @typedef {1 | 2} RoleByte
 */

/**
 * A role's name, as OracleKeyMessage.ROLE_NAME gives it.
 * @typedef {'oracle' | 'availability'} RoleName
 */

/**
 * Parsed representation of an OracleKeyMessage.
 *
 * @typedef {object} ParsedOracleKeyMessage
 * @property {RoleByte} role
 *   The role byte, a value of ROLE.
 * @property {Uint8Array} pubkey
 *   The 33-byte compressed secp256k1 pubkey. First byte is 0x02 or
 *   0x03 (Y-coordinate parity indicator). Remaining 32 bytes are the
 *   X coordinate.
 * @property {number} bytesConsumed
 *   Always 35. Exposed for caller symmetry with variable-length parsers.
 */

/**
 * Parsed representation of an UnclaimedPaymentMessage.
 *
 * @typedef {object} ParsedUnclaimedPaymentMessage
 * @property {Uint8Array} hash
 *   The 32-byte app message hash the void names.
 * @property {string} hashHex
 *   The same hash as 64 lower-case hex characters, the form app payments
 *   and app messages carry it in.
 * @property {number} bytesConsumed
 *   Always 33. Exposed for caller symmetry with variable-length parsers.
 */

/**
 * A group action's name: a key of PolicyGroupMessage.GROUP_ACTION.
 * @typedef {'upsert' | 'delete'} GroupActionName
 */

/**
 * An address type's name: a key of PolicyGroupMessage.ADDR_TYPE.
 * @typedef {'bitcoin' | 'ethereum'} AddrTypeName
 */

/**
 * @typedef {object} ParsedDefinition
 * @property {'definition'} subtype
 * @property {number} groupId
 * @property {number} bitmap - 32-bit feature bitmap
 * @property {number} actionByte
 * @property {GroupActionName|null} action - null for a byte no action is defined at
 * @property {number} bytesConsumed
 */

/**
 * @typedef {object} ParsedMembershipFluxid
 * @property {number} addrType - ADDR_TYPE value
 * @property {AddrTypeName|null} addrTypeName
 * @property {Uint8Array} bytes - raw address bytes (21 for bitcoin, 20 for ethereum)
 */

/**
 * @typedef {object} ParsedMembership
 * @property {'membership'} subtype
 * @property {number} groupId
 * @property {number} actionByte
 * @property {GroupActionName|null} action - null for a byte no action is defined at
 * @property {ParsedMembershipFluxid[]} fluxids
 * @property {number} bytesConsumed
 */

/**
 * A fluxid as a membership message carries it: its address type and bytes.
 * @typedef {object} EncodedFluxid
 * @property {number} type - an ADDR_TYPE value
 * @property {Uint8Array} bytes
 */

/**
 * Dispatched result envelope: the parsed message, by the kind its first byte names.
 *
 * @typedef {{kind: 'price', message: ParsedPriceMessage, firstByte: number}
 *   | {kind: 'rate', message: ParsedRateMessage, firstByte: number}
 *   | {kind: 'price-modifier', message: ParsedPriceModifierMessage, firstByte: number}
 *   | {kind: 'oracle-key', message: ParsedOracleKeyMessage, firstByte: number}
 *   | {kind: 'unclaimed-payment', message: ParsedUnclaimedPaymentMessage, firstByte: number}
 *   | {kind: 'policy-group', message: ParsedDefinition | ParsedMembership, firstByte: number}
 *   | {kind: 'legacy-price' | 'unknown', message: null, firstByte: number}} DispatchResult
 */

/**
 * A price message in a history, at its position and its block's time.
 * @typedef {object} PriceMessageEntry
 * @property {number} chainHeight
 * @property {number} txIndex
 * @property {number} blockTime - seconds
 * @property {ParsedPriceMessage} message
 */

/**
 * A price modifier message in a history, at its position and its block's time.
 * @typedef {object} PriceModifierEntry
 * @property {number} chainHeight
 * @property {number} txIndex
 * @property {number} blockTime - seconds
 * @property {ParsedPriceModifierMessage} message
 */

/**
 * A rate message in a history, at its position and its block's time.
 * @typedef {object} RateMessageEntry
 * @property {number} chainHeight
 * @property {number} txIndex
 * @property {number} blockTime - seconds
 * @property {ParsedRateMessage} message
 */

/**
 * An oracle key message in a history, at its position.
 * @typedef {object} OracleKeyEntry
 * @property {number} chainHeight
 * @property {number} txIndex
 * @property {ParsedOracleKeyMessage} message
 */

/**
 * A void in a history, at its position.
 * @typedef {object} UnclaimedPaymentEntry
 * @property {number} chainHeight
 * @property {number} txIndex
 * @property {ParsedUnclaimedPaymentMessage} message
 */

/**
 * The rate a RateMessage is built from; the timestamp defaults to now.
 * @typedef {object} RateConfig
 * @property {number} fluxUsdPriceE4 - FLUX/USD × 10000, uint32
 * @property {number|undefined} [timestamp] - unix seconds, uint32
 */

/**
 * A group definition to build.
 * @typedef {object} GroupDefinitionInput
 * @property {number} groupId - 0-255
 * @property {number | Record<string, boolean>} grants - a 32-bit bitmap, or feature name → granted
 * @property {GroupActionName | number | undefined} [action] - upsert when absent
 */

/**
 * A group membership batch to build.
 * @typedef {object} GroupMembershipInput
 * @property {number} groupId - 0-255
 * @property {Array<string | EncodedFluxid>} fluxids - addresses, or their encoded form
 * @property {GroupActionName | number | undefined} [action] - upsert when absent
 */

/**
 * One group of a bootstrap config: its definition, and its membership when it
 * names fluxids (absent for a group with no membership).
 * @typedef {GroupDefinitionInput & {fluxids?: Array<string | EncodedFluxid>,
 *   membershipAction?: GroupActionName | number}} GroupConfig
 */

/**
 * A bootstrap config (config/bootstrap-schema.json): the messages a launch publishes.
 * @typedef {object} BootstrapConfig
 * @property {PriceFields} [price]
 * @property {ModifierFields} [modifier]
 * @property {RateConfig} [rate]
 * @property {{pubkey: Uint8Array | string}} [oracleKey] - the oracle's key
 * @property {GroupConfig[]} [groups]
 */

/**
 * What a built payload says it sets: a PriceMessage.
 * @typedef {object} PriceSummary
 * @property {'PriceMessage'} type
 * @property {2} versionByte
 * @property {PriceFields} fields
 * @property {Record<string, string>} annotations - each field's value in words
 */

/**
 * What a built payload says it sets: a PriceModifierMessage.
 * @typedef {object} ModifierSummary
 * @property {'PriceModifierMessage'} type
 * @property {4} versionByte
 * @property {ModifierFields} fields
 * @property {Record<string, string>} annotations - each field's value in words
 */

/**
 * What a built payload says it sets: a RateMessage.
 * @typedef {object} RateSummary
 * @property {'RateMessage'} type
 * @property {3} versionByte
 * @property {number} timestamp
 * @property {number} fluxUsdPriceE4
 * @property {string} usdPerFlux
 */

/**
 * What a built payload says it sets: an OracleKeyMessage.
 * @typedef {object} OracleKeySummary
 * @property {'OracleKeyMessage'} type
 * @property {5} versionByte
 * @property {RoleName} role
 * @property {string} pubkeyHex
 */

/**
 * What a built payload says it sets: an UnclaimedPaymentMessage.
 * @typedef {object} UnclaimedPaymentSummary
 * @property {'UnclaimedPaymentMessage'} type
 * @property {6} versionByte
 * @property {string} hashHex
 */

/**
 * What a built payload says it sets: a group definition.
 * @typedef {object} GroupDefinitionSummary
 * @property {'PolicyGroupMessage'} type
 * @property {'definition'} subtype
 * @property {32} versionByte
 * @property {number} groupId
 * @property {number} bitmap
 * @property {string} bitmapHex
 * @property {string[]} features - the feature names the bitmap grants
 * @property {string | undefined} action - the action's name when given by name
 */

/**
 * What a built payload says it sets: a group membership batch.
 * @typedef {object} GroupMembershipSummary
 * @property {'PolicyGroupMessage'} type
 * @property {'membership'} subtype
 * @property {32} versionByte
 * @property {number} groupId
 * @property {string[]} fluxids - each as given, or its bytes as hex
 * @property {number} fluxidCount
 * @property {string | undefined} action - the action's name when given by name
 */

/**
 * Any built payload's summary.
 * @typedef {PriceSummary | ModifierSummary | RateSummary | OracleKeySummary
 *   | UnclaimedPaymentSummary | GroupDefinitionSummary | GroupMembershipSummary} PayloadSummary
 */

/**
 * A payload built for broadcast: its bytes, the OP_RETURN script carrying them,
 * and what it sets.
 * @template {PayloadSummary} S
 * @typedef {object} BuiltPayload
 * @property {Uint8Array} bytes
 * @property {number} byteLength
 * @property {string} payloadHex
 * @property {string} scriptHex - the OP_RETURN script
 * @property {S & {warnings: string[]}} summary - `warnings` names a payload no node will relay
 */

/**
 * A group's built messages.
 * @typedef {object} BuiltGroup
 * @property {BuiltPayload<GroupDefinitionSummary>} definition
 * @property {BuiltPayload<GroupMembershipSummary>} [membership]
 */

/**
 * The messages a bootstrap config builds to.
 * @typedef {object} BuiltConfig
 * @property {Array<BuiltPayload<PriceSummary>>} [price] - one or more, each within the OP_RETURN limit
 * @property {BuiltPayload<ModifierSummary>} [modifier]
 * @property {BuiltPayload<RateSummary>} [rate]
 * @property {BuiltPayload<OracleKeySummary>} [oracleKey]
 * @property {BuiltGroup[]} [groups]
 */

/**
 * One step of a broadcast plan: a message of kind `K` whose built summary is `S`.
 * @template {string} K
 * @template {PayloadSummary} S
 * @typedef {object} BroadcastStepOf
 * @property {number} step - from 1, in broadcast order
 * @property {string} id
 * @property {string} message - the message, for a reader
 * @property {K} kind - the message's kind, as verifyPayload names it
 * @property {string} versionByte - as hex, e.g. "0x02"
 * @property {number} byteLength
 * @property {Omit<S, 'type' | 'versionByte' | 'warnings'>} contents - what the message sets
 * @property {string} scriptHex
 * @property {string} payloadHex
 * @property {string[]} dependsOn - ids of the steps that must be mined first
 * @property {string} [note]
 */

/**
 * One step of a broadcast plan.
 * @typedef {BroadcastStepOf<'price', PriceSummary>
 *   | BroadcastStepOf<'price-modifier', ModifierSummary>
 *   | BroadcastStepOf<'oracle-key', OracleKeySummary>
 *   | BroadcastStepOf<'policy-group', GroupDefinitionSummary>
 *   | BroadcastStepOf<'policy-group', GroupMembershipSummary>} BroadcastStep
 */

/**
 * The ordered foundation broadcast of a bootstrap config.
 * @typedef {object} BroadcastPlan
 * @property {1} planVersion
 * @property {string} sender
 * @property {BroadcastStep[]} steps
 */

/**
 * What every decoded payload reports, whatever its kind.
 * @typedef {object} VerifiedPayloadBase
 * @property {number} firstByte
 * @property {number} byteLength
 * @property {string[]} warnings
 */

/**
 * A decoded fee schedule, or price modifier: its fields, each in words, and any
 * tag this version does not name (tag number → value).
 * @template {'price' | 'price-modifier'} K
 * @template F
 * @typedef {VerifiedPayloadBase & {
 *   kind: K,
 *   fields: F,
 *   annotations: Record<string, string>,
 *   unknownTags?: Record<string, number>,
 * }} VerifiedFieldsPayload
 */

/**
 * What a payload decodes to, for a reader checking it before broadcast: the
 * fields of the kind its first byte names.
 * @typedef {VerifiedFieldsPayload<'price', PriceFields>
 *   | VerifiedFieldsPayload<'price-modifier', ModifierFields>
 *   | VerifiedPayloadBase & {kind: 'rate', timestamp: number, fluxUsdPriceE4: number,
 *       usdPerFlux: string, timestampIso: string}
 *   | VerifiedPayloadBase & {kind: 'oracle-key', role: RoleName, pubkeyHex: string,
 *       pubkeyPrefix: 'even' | 'odd'}
 *   | VerifiedPayloadBase & {kind: 'unclaimed-payment', hashHex: string}
 *   | VerifiedPayloadBase & {kind: 'policy-group', subtype: 'definition', groupId: number,
 *       action: GroupActionName | null, bitmap: number, bitmapHex: string, features: string[],
 *       unknownBits: number[]}
 *   | VerifiedPayloadBase & {kind: 'policy-group', subtype: 'membership', groupId: number,
 *       action: GroupActionName | null, fluxids: Array<{type: AddrTypeName | 'unknown', hex: string}>,
 *       fluxidCount: number}
 *   | VerifiedPayloadBase & {kind: 'legacy-price' | 'unknown'}} VerifiedPayload
 */

export {};

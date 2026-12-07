// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * The structured inputs a v9 spec is priced from.
 *
 * Instance scaling:
 *
 *   - CPU, RAM, and disk (including component-level rootFsGb and swapGb) scale with
 *     spec.instances. A 3-instance app uses 3× the per-component
 *     resource totals.
 *   - Port counts scale with instances — each instance occupies its
 *     own UPnP cluster slot for every port it binds. A named replica
 *     binds the ports of its own effective view, so its override
 *     decides the tier of the port it occupies.
 *   - Static IP scales with instances (each instance gets its own IP
 *     when staticIp is true).
 *   - All feature fees (LB, domains, certs, placement, lifecycle,
 *     security) are flat per spec and do NOT scale with instances.
 *
 * Unit conventions:
 *
 *   - `cpuMillicores` is the exact quantity: whole thousandths of a core
 *     across all components, times instances. `cpuUnits` is the same
 *     quantity in the price list's unit, 0.1 core, and is fractional off
 *     the tenth: 0.25 cores is 2.5 units. Price message cpuRate is per
 *     0.1 core, and the engine charges the exact quantity pro rata.
 *   - `memoryMb` is the exact quantity: whole megabytes across all
 *     components, times instances. `memoryUnits` is it in the price list's
 *     100-MB unit, 512 MB being 5.12. Price message memoryRate is per
 *     100 MB.
 *   - `storageUnits` is an integer count of 1-GB units, summed across
 *     `persistentStorage.sizeGb + rootFsGb + swap.sizeGb` for every
 *     component, times instances. `rootFsGb` is the container root
 *     filesystem budget (image + writable layer).
 *   - `stdPortCount` and `premPortCount` are counts of host ports
 *     after tier classification, times instances.
 *
 * @typedef {object} PricingInputs
 * @property {number} cpuMillicores
 *   Whole thousandths of a core across all components, multiplied by
 *   instances.
 * @property {number} memoryMb
 *   Whole megabytes across all components, multiplied by instances.
 * @property {number} cpuUnits
 *   `cpuMillicores` in 0.1-core units; fractional off the tenth.
 * @property {number} memoryUnits
 *   `memoryMb` in 100-MB units; fractional off the hundred.
 * @property {number} storageUnits
 *   Total GB of storage across all components (persistent + root
 *   filesystem + swap), multiplied by instances.
 * @property {number} stdPortCount
 *   Count of standard-tier hostPorts bound across all instances.
 * @property {number} premPortCount
 *   Count of premium-tier hostPorts bound across all instances.
 * @property {boolean} staticIp
 *   True if placement.staticIp is set. Pricing downstream multiplies
 *   the rate by instances (a 3-instance app with staticIp needs 3 IPs).
 * @property {number} instances
 *   Raw instance count, exposed for downstream price math that needs
 *   it (e.g., staticIp multiplication).
 * @property {boolean} hasHttpLb
 *   True if any component has a loadBalancing entry with mode="http".
 * @property {boolean} hasTcpLb
 *   True if any component has a loadBalancing entry with mode="tcp".
 * @property {number} customDomainCount
 *   Sum of custom domain names across every loadBalancing entry.
 * @property {number} managedCertCount
 *   Count of loadBalancing entries with managedCertificates=true.
 * @property {boolean} hasBackendTls
 *   True if any LB entry has a non-null backendTls block.
 * @property {boolean} hasStickySessions
 *   True if any LB entry has a non-null stickySessions block.
 * @property {boolean} hasDataCenter
 *   True if placement.dataCenter is set.
 * @property {boolean} hasGeoRestrict
 *   True if placement.geoAllow or placement.geoDeny is non-null and
 *   non-empty. Either allow or deny is enough to count as restricted.
 * @property {boolean} hasEncryptedSpec
 *   Whether the spec was submitted encrypted. Driven by the caller-supplied
 *   `options.isEncrypted` flag, NOT inferred from any field: the pricer sees
 *   only the decrypted canonical shape, so the caller (which holds the domain
 *   spec) reads the real encryption status and passes it.
 * @property {boolean} hasGracefulShutdown
 *   True if any component has a non-null shutdown config block.
 * @property {boolean} hasPreStop
 *   True if any component has a non-null preStop hook.
 * @property {boolean} hasTelemetry
 *   True if the spec has a non-null telemetry block (any provider).
 * @property {boolean} hasMesh
 *   True if spec.network.mesh is true.
 * @property {boolean} hasDependencies
 *   True if the spec declares any dependencies edge (inter-app
 *   relationships used at all).
 * @property {boolean} hasNetworkSharing
 *   True if any dependencies edge carries network: true (app-to-app
 *   docker-network sharing declared). Child of hasDependencies by
 *   construction — a network edge is an edge.
 * @property {boolean} hasContentBlobs
 *   True if any component mount has a non-null contentRef.
 * @property {boolean} hasContentSlots
 *   True if any component mount has a non-null contentSlot.
 * @property {boolean} hasNamedReplicas
 *   True if the placement pins replica names to identities (mode 'pinned').
 * @property {boolean} hasDnsLb
 *   True if any loadBalancing entry uses the PowerDNS provider
 *   (provider === "powerdns"). Distinct from hasHttpLb / hasTcpLb which
 *   track HAProxy-based routing.
 * @property {boolean} hasSync
 *   True if any component's persistentStorage has a non-null sync
 *   config (Syncthing replication active). Priced via syncFee in
 *   v9.x — the positive fee reflects Syncthing peer-to-peer bandwidth
 *   overhead.
 */

/**
 * A constructed v9 spec as the pricer reads it: a FluxAppSpecV9, a sealed
 * SealedSpecV9, an OpenedSpec delegating to one, or anything that answers the
 * same. A canonical object is constructed with `FluxAppSpecV9.fromCanonical` first.
 * @typedef {object} PriceableSpec
 * @property {number} version
 * @property {number} instances
 * @property {import('@runonflux/flux-spec').Placement} placement
 * @property {() => import('@runonflux/flux-spec').ResourceTotals | null} resourceTotals - null
 *   when the spec states no summary
 * @property {() => import('@runonflux/flux-spec').FeatureSummary | null} featureSummary - null
 *   when the spec states no summary
 */

/**
 * The pricing tier of a host port.
 * @typedef {'standard' | 'premium'} PortTier
 */

/**
 * Unified adjustment entry shape for surcharges and discounts.
 *
 * The network's surcharges and discounts (networkAdjustments.js) are
 * arrays of AdjustmentEntry values. The PricingEngine applies surcharges
 * first (additive to gross), then discounts (subtractive from the
 * surcharged total).
 *
 * Three entry types cover all practical pricing adjustments:
 *
 *   - basisPoints: scales the target subtotal by value/10000 (500 = 5%)
 *   - flat:        adds or subtracts a fixed microdollar amount
 *   - perUnit:     adds or subtracts value × units microdollars
 *
 * @typedef {object} AdjustmentEntryCommon
 * @property {string} name
 *   Stable identifier, e.g. "duration-180d", "instance-tier-2".
 * @property {number} value
 *   Meaning depends on type: basis points (0-10000) for basisPoints,
 *   microdollar amount for flat, microdollar rate per unit for perUnit.
 *   The engine applies every entry to a microdollar subtotal and converts
 *   the total to satoshis afterwards.
 * @property {'commodity' | 'features' | 'total'} target
 *   Which subtotal the adjustment applies to.
 * @property {string} reason
 *   Human-readable explanation shown in UI breakdowns.
 */

/**
 * A pricing adjustment: a perUnit entry carries the count of units to multiply
 * by (e.g., instances above a threshold).
 * @typedef {AdjustmentEntryCommon & ({type: 'basisPoints' | 'flat', units?: undefined}
 *   | {type: 'perUnit', units: number})} AdjustmentEntry
 */

/**
 * Return shape is a rich policy result; networkFreeUpdate
 * (networkAdjustments.js) reads it for the engine. Keeping the rich shape
 * here preserves the reason string even on rejection, which is useful for
 * user-facing error messages.
 *
 * There is deliberately no adjusted-expiry field. A free update buys no time,
 * so it must not move the app's expiry — but shortening the ttl it carries
 * would rewrite content its owner signed. The caller keeps the app's existing
 * term start instead, leaving the signed spec untouched.
 *
 * @typedef {object} FreeUpdateCheckResult
 * @property {boolean} free
 *   True if all conditions pass and the update qualifies as free.
 * @property {string} reason
 *   Human-readable explanation — always present. On success, a
 *   short "free update" tag; on failure, the first failing rule.
 * @property {boolean} [refused]
 *   Present (true) only when every spec rule passed and the rate limit
 *   alone rejected: the update is free-shaped but its allowance is spent,
 *   and the consumer must refuse it rather than price it.

 */

/**
 * An app event the free-update rate limit counts: `fluxappupdate` or
 * `zelappupdate` events are updates; any other type is not counted.
 * @typedef {object} AppEvent
 * @property {string} type
 * @property {number} timestamp - milliseconds
 */

/**
 * The prices in force at a price moment: plain data, so a node can serve it and
 * a client rebuild the same engine with `PricingEngine.from`.
 * @typedef {object} PricesInForce
 * @property {import('../chain/types.js').PriceFields} prices - the price message's values in
 *   force: commodity rates and feature fees
 * @property {number | null} fluxUsdPriceE4 - the FLUX/USD rate in force, or null
 * @property {import('../chain/types.js').ModifierFields} modifiers - the price-modifier values in force
 */

/**
 * The chain histories the prices in force are resolved from; one that is null
 * contributes nothing.
 * @typedef {object} PriceHistories
 * @property {?{resolveAt: (at: import('../chain/types.js').PriceMoment) => import('../chain/types.js').PriceFields}|undefined} [prices]
 *   PriceMessageHistory
 * @property {?{resolveAt: (at: import('../chain/types.js').PriceMoment) => ?{fluxUsdPriceE4: number}}|undefined} [rates]
 *   RateMessageHistory
 * @property {?{resolveAt: (at: import('../chain/types.js').PriceMoment) => import('../chain/types.js').ModifierFields}|undefined} [modifiers]
 *   PriceModifierHistory
 */

/**
 * What a PricingEngine is built from.
 * @typedef {object} PricingEngineOptions
 * @property {import('../chain/types.js').PriceFields} commodityRates
 *   Map of commodity field name → USD microdollar rate. Sourced
 *   from PriceMessageHistory.resolveAt(at) in typical usage.
 *   Missing keys default to 0.
 * @property {import('../chain/types.js').PriceFields} featureFees
 *   Map of feature-fee field name → USD microdollar fee. Same
 *   sourcing as commodityRates (both come from the same resolveAt
 *   call). Separated here for clarity in the engine's math.
 * @property {import('../chain/types.js').ModifierFields} modifiers
 *   The price-modifier values in force (PriceModifierHistory.resolveAt):
 *   the network's surcharges, discounts, update discount and fiat markup
 *   are read from them. `{}` applies none.
 * @property {number | null | undefined} [fluxUsdPriceE4]
 *   Current FLUX/USD rate in E4-scaled form (price × 10000), resolved
 *   from RateMessageHistory.resolveAt(at).fluxUsdPriceE4. Required
 *   for converting the USD-denominated subtotals to FLUX satoshis.
 *   When null, commodity pricing returns 0 sats and only the FLUX
 *   backstop floor (minPriceFluxSats) applies.
 */

/**
 * @typedef {object} PricingContext
 * @property {number|undefined} [height] - the height the price is computed at
 * @property {number} duration - the term in seconds (a v9 spec's ttl)
 * @property {number|undefined} [asOf] - the confirming block's time in ms; the free-update
 *   rate-limit windows end here, never at the reading node's clock
 * @property {boolean} isEncrypted - whether the spec was submitted encrypted,
 *   a fact the decrypted shape cannot show; drives the encryptedSpec fee
 * @property {Map<string, number>|undefined} [oldMetered] - update only: every quantity the
 *   pricer meters for the prior spec (meteredQuantities of its breakdown)
 * @property {AppEvent[]|undefined} [recentEvents] - update only: the app's recent applied
 *   updates, which the free-update rate limit counts
 * @property {boolean|undefined} [extend] - update only: the event's signed `extend` flag;
 *   a renewal is never free
 * @property {number | null | undefined} [oldScaledPriceMicrodollars] - update only: a v9 old spec
 *   priced at prevHeight rates, scaled to its own ttl (pre-minPrice-floor microdollars)
 * @property {number | null | undefined} [oldTermPriceFluxSats] - update only: a v1-v8 old spec's term
 *   priced in FLUX by the legacy engine at prevHeight (LegacyPricingEngine.termPrice)
 * @property {number | null | undefined} [remainingSeconds] - update only: unused seconds left on the
 *   prior term (spec.remainingSeconds)
 * @property {number | null | undefined} [oldTtl] - update only: the prior term's length in seconds
 *   (spec.termSeconds)
 * @property {undefined} [updateDiscountBp] - refused: the update discount is a price
 *   modifier, read from the modifiers in force
 */

/**
 * One commodity's line: quantity, rate and their product.
 * @typedef {{units: number, rate: number, subtotal: number}} CommodityLine
 */

/**
 * One port tier's line.
 * @typedef {{count: number, rate: number, subtotal: number}} PortLine
 */

/**
 * @typedef {object} CommodityBreakdown
 * @property {CommodityLine} cpu
 * @property {CommodityLine} memory
 * @property {CommodityLine} storage
 * @property {{standard: PortLine, premium: PortLine}} ports
 * @property {{present: boolean, rate: number, subtotal: number}} staticIp
 * @property {number} subtotal
 */

/**
 * @typedef {object} FeatureLeaf
 * @property {import('../features/types.js').FeatureFeeKind} kind - pricing nature: flat fee vs count x rate
 * @property {import('../features/types.js').FeatureGroup} group - billing/display bucket
 * @property {boolean} applies - whether the feature is in use (units > 0)
 * @property {number} units - pricing quantity: flat -> 0|1, perUnit -> the count
 * @property {number} unitFee - on-chain fee per unit (USD microdollars)
 * @property {number} subtotal - units x unitFee
 */

/**
 * @typedef {object} FeatureBreakdown
 * @property {Record<import('../features/types.js').FeatureKey, FeatureLeaf>} byKey - one
 *   normalized leaf per feature, keyed by registry feature key; projected one-to-one
 *   from FEATURE_REGISTRY.
 * @property {number} subtotal - sum of every leaf subtotal (per-period microdollars)
 */

/**
 * @typedef {object} PriceBreakdown
 * @property {CommodityBreakdown} commodity
 * @property {FeatureBreakdown} features
 * @property {AdjustmentEntry[]} surcharges
 * @property {AdjustmentEntry[]} discounts
 * @property {number} grossMicrodollars
 *   commodity.subtotal + features.subtotal, per-period and pre-scaling/
 *   adjustments (USD × 10^6). Line-item breakdowns are also per-period.
 * @property {number} durationSeconds
 *   The ttl the spec was priced for (ctx.duration). 0 for a cancellation.
 * @property {number} standardPeriodSeconds
 *   The period the commodity/feature rates are quoted per (PriceMessage tag 9,
 *   or the launch default). The scale factor is durationSeconds/this.
 * @property {number} scaledCommodityMicrodollars
 *   commodity.subtotal scaled by durationSeconds/standardPeriodSeconds.
 * @property {number} scaledFeatureMicrodollars
 *   features.subtotal scaled by durationSeconds/standardPeriodSeconds.
 * @property {number} scaledGrossMicrodollars
 *   scaledCommodity + scaledFeature — the duration-scaled base the adjustment
 *   stages operate on.
 * @property {number} preFloorMicrodollars
 *   Total after surcharges and discounts, before the USD floor (microdollars).
 * @property {number} adjustedMicrodollars
 *   After surcharges, discounts, and USD floor (microdollars). This is the amount converted to satoshis via the oracle rate.
 * @property {number} minPriceMicrodollars
 *   USD-denominated floor from PriceMessage tag 7 (microdollars).
 * @property {number} total
 *   Final price in FLUX satoshis after oracle conversion and backstop.
 * @property {number} minPriceFluxSats
 *   FLUX-denominated backstop from PriceMessage tag 8 (satoshis).
 *   Applied when the oracle is unavailable or converts to too few sats.
 * @property {number | null} fluxUsdPriceE4
 *   The FLUX/USD E4-scaled rate used for conversion, or null if no
 *   rate was available. Echoed back for audit/UI transparency.
 * @property {number | null} ratesHeight
 *   Block height at which the rates were intended to apply
 *   (from ctx.height), or null if not specified.
 * @property {true} [isCancellation]
 *   Present on a ttl=0 cancellation, priced free.
 */

/**
 * An update's price: the new spec's breakdown, the credit for the prior term's
 * unused time and the update discount on the net.
 * @typedef {PriceBreakdown & {
 *   isUpdate: true,
 *   newScaledMicrodollars: number,
 *   oldScaledMicrodollars: number,
 *   creditMicrodollars: number,
 *   updateDiscountBp: number,
 *   remainingSeconds: number,
 *   oldTtl: number,
 *   chargeableMicrodollars: number,
 * }} UpdatePriceBreakdown
 */

/**
 * A v1-v8 component as legacy pricing reads it.
 * @typedef {object} LegacyComponent
 * @property {string} name
 * @property {number} cpu
 * @property {number} memory
 * @property {?{sizeGb?: number}|undefined} [persistentStorage]
 * @property {() => number[]} hostPorts
 */

/**
 * A v1-v8 spec as legacy pricing reads it, through the questions every spec
 * answers: readable, opened or sealed. A sealed one answers null where it
 * cannot tell.
 * @typedef {object} LegacySpec
 * @property {string} name
 * @property {number} version
 * @property {number} instances
 * @property {number|null} expire - the subscription in blocks; null for the default lifetime
 * @property {boolean} isEncrypted
 * @property {boolean} pricesFlatPerApp
 * @property {import('@runonflux/flux-spec').Chain} chain
 * @property {import('@runonflux/flux-spec').Placement} placement
 * @property {() => import('@runonflux/flux-spec').ResourceTotals | null} resourceTotals
 * @property {() => number[] | null} hostPorts
 */

/**
 * A readable v1-v8 spec, whose components the free-update rule compares by name.
 * @typedef {LegacySpec & {
 *   componentEntries: () => Array<[string, LegacyComponent]>,
 *   getComponent: (name: string) => LegacyComponent | undefined,
 * }} ReadableLegacySpec
 */

/**
 * A legacy rate card: per-resource monthly FLUX rates and the floors.
 * @typedef {object} LegacyRateCard
 * @property {number} cpu - per 0.1 core
 * @property {number} ram - per 100 MB
 * @property {number} hdd - per GB
 * @property {number} port - per premium port
 * @property {number} scope - for a pinned or encrypted app
 * @property {number} staticip
 * @property {number} minPrice - FLUX floor
 * @property {number} [minUSDPrice] - USD floor; the operator's table carries it, the chain's cards do not
 */

/**
 * A rate card from chain parameters, in force above its height.
 * @typedef {LegacyRateCard & {height: number}} LegacyChainRateCard
 */

/**
 * The operator's USD table.
 * @typedef {LegacyRateCard & {multiplier: number, minUSDPrice: number, fluxmultiplier: number}} LegacyUsdRates
 */

/**
 * A marketplace template the quote multiplies by.
 * @typedef {{name: string, multiplier?: number}} LegacyMarketplaceApp
 */

/**
 * What a LegacyPricingEngine is built from.
 * @typedef {object} LegacyPricingEngineOptions
 * @property {LegacyChainRateCard[]} chainRates - rate cards from chain parameters,
 *   each with a `height`. The card in force is the last one below the height
 *   being priced.
 * @property {LegacyUsdRates | null | undefined} [usdRates] - the operator's USD table. Carries
 *   `multiplier`, `minUSDPrice` and `fluxmultiplier`, which the chain's cards
 *   do not; only the quote uses it, and needs it.
 * @property {LegacyMarketplaceApp[] | undefined} [marketplaceApps] - marketplace templates, each
 *   with a `name` and optional `multiplier`.
 * @property {number | null | undefined} [fluxUsdRate] - USD per FLUX, a positive number; the quote needs it.
 */

/**
 * The message an update supersedes and the height it was mined at.
 * @typedef {{spec: LegacySpec, height: number}} LegacyPrevious
 */

/**
 * The USD and FLUX quote of a v1-v8 message.
 * @typedef {{usd: number, flux: number, fluxDiscount: number | string}} LegacyQuote
 */

/**
 * What checkLegacyFreeUpdate is asked about (see its parameters).
 * @typedef {object} LegacyFreeUpdateInput
 * @property {LegacySpec | null} oldSpec
 * @property {LegacySpec} newSpec
 * @property {number} expiresAtHeight
 * @property {number[]|undefined} [recentEvents]
 * @property {number} height
 */

export {};

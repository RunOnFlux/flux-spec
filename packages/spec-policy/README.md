# @runonflux/flux-spec-policy

Pricing, feature entitlements, and the on-chain messages that govern both.

This package answers two questions about a spec that the spec itself cannot: **may this be
registered**, and **what does it cost**. Both answers come from consensus state published
on chain, not from constants in code.

```
npm install @runonflux/flux-spec-policy
```

ESM only, Node 24+. Depends on `@runonflux/flux-spec`.

## Pricing

```js
import { PricingEngine } from '@runonflux/flux-spec-policy';

// The network's engine at a price moment, from the three chain histories.
const engine = PricingEngine.at({ prices, rates, modifiers }, at);
const breakdown = await engine.price(spec, { height: at.height, duration, isEncrypted });
const usd = engine.fiatPriceOf(breakdown.total);

// A node serves the prices in force (GET /v2/apps/prices); a client rebuilds the same engine.
const inForce = PricingEngine.inForceAt({ prices, rates, modifiers }, at);
const sameEngine = PricingEngine.from(inForce);
```

The network's price is the rates, the FLUX/USD rate and the price modifiers in force at the
message's moment, all on chain. The rules that read the modifiers — the duration discounts,
the instance-count surcharges, the update discount, the free-update rule and the fiat
markup — are this package's; a caller supplies the values, never the rules.

**Units are the thing to get right.** The engine works in **microdollars** (USD × 10⁶) for
every rate, subtotal and gross figure, and converts only `breakdown.total` to **FLUX
satoshis** using the oracle rate. Treating a microdollar figure as satoshis is wrong by two
orders of magnitude *and* in the wrong currency.

`breakdown.features.byKey` is a flat map, each entry carrying its own `group`, `applies`,
`units`, `unitFee` and `subtotal` — iterate it rather than reaching for named fields, so
new features appear without a code change.

## Entitlements

```js
import { FeatureEntitlements } from '@runonflux/flux-spec-policy';

const entitlements = new FeatureEntitlements({ groupHistory });  // a PolicyGroupHistory
const { grantedFeatures } = entitlements.resolve(fluxid, height);
```

Features are gated by a bitmap granted to policy groups on chain. Every fluxid is
implicitly in group 0; access is the union of every group it belongs to. A group's
bitmap must be closed under the feature tree: a child feature is granted together with
its parent, in the same group, because a definition binds every future member of the
group and a member holding the child alone holds nothing. The encoder refuses a
definition that is not closed, so groups cannot be layered on one another.

## Chain messages

Seven message types encode to OP_RETURN payloads: price, price modifier, rate, oracle key,
group definition, group membership and unclaimed payment. `buildFromConfig` encodes a whole
bootstrap from one config file, and `buildBroadcastPlan` turns that into a dependency-
ordered runbook. Both assume a config that `validateBootstrapConfig` has accepted; run it
first, as the CLI does, because the builders enforce only what the wire can express.

A soft-fork message takes effect at `SOFT_FORK_EFFECTIVE_DEPTH` (40 blocks) — pinned to
fluxd's reorg limit, so an effective message is one that cannot be rolled back.

`examples/bootstrap-walkthrough.mjs` builds every message of a bootstrap, encodes and decodes each, and
verifies the round-trip, narrating the broadcast sequence as it goes.

## Licence

[Blue Oak Model License 1.0.0](./LICENSE)

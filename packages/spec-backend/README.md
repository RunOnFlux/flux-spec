# @runonflux/flux-spec-backend

Legacy spec versions, encryption, app events, and the deployment projection.

Where [`@runonflux/flux-spec`](https://www.npmjs.com/package/@runonflux/flux-spec) defines
what a current spec is, this package handles everything around it: the eight older wire
formats (v1–v8) still on chain, encrypted (enterprise) apps, the signed event envelope, and the
view a node deploys from.

```
npm install @runonflux/flux-spec-backend
```

ESM only, Node 24+. Depends on `@runonflux/flux-spec`.

## Loading a spec of unknown shape

`deserializeSpec` is the front door. It consults each encrypted class's own wire detector
first, so an enterprise app arrives as a `SealedSpec` rather than being force-fed to a
cleartext class:

```js
import { Chain } from '@runonflux/flux-spec';
import { deserializeSpec } from '@runonflux/flux-spec-backend';

const spec = deserializeSpec(blob, { chain: Chain.MAIN });  // every v1-v8 door reads the chain
if (spec.sealed) { /* contents are still ciphertext */ }
```

`versionClassFor(version)` answers the class of any spec version, v1–v9, for its doors:
`versionClassFor(blob.version).fromSubmission(blob, { chain })`, or `fromPrivateSubmission` for a
private one.

**`sealed` and `isEncrypted` answer different questions**, and the difference matters:

- `sealed` — *"can you be read right now?"* Use this for guards.
- `isEncrypted` — *"is this an encrypted app?"* An identity fact, used for routing and fees.

A decrypted enterprise app is `isEncrypted: true, sealed: false`. Guarding on the wrong
one refuses work on a spec whose contents are right there.

## Upgrading a legacy spec

```js
const draft = await spec.upgradeDraft({ confirmationHeight: height, resolveStorageRef });
draft.complete;   // false until every entry in draft.errors is resolved
draft.warnings;   // what the upgrade changed, for the owner to review
```

A draft is the spec in the current version's shape, for its owner to finish and sign. It
may be incomplete — v9 requires contacts a legacy spec may not have — and `warnings` is
load-bearing: an upgrade can be lossy in ways an owner must review before signing (legacy
ports become TCP-only; a domain used on several ports maps to one backend).

A readable spec answers a `SpecDraft`, whose `document` is open. An `OpenedSpec` answers an
`OpenedSpecDraft`, which has no wire form: `sealForView()` seals it to the owner's viewer
key. So does a spec whose Flux Storage references were inlined, since those values were
kept off chain because they are secret. A sealed spec has no `upgradeDraft`: decrypt it.

## Events

`SignedAppEvent` and `ConfirmedAppEvent` wrap a spec with its signature, hash and chain
position. Content-hash verification is deliberately split:

```js
event.verifyContentHash();                    // throws on a sealed spec
event.verifyContentHashFromDecrypted(spec);   // decrypt first, then verify
```

The content hash is taken over the *cleartext* canonical form, so a sealed spec has none
of its own — hashing its ciphertext would mint a second, wrong identity for the same app.

## Deployment

`DeploymentSpec.fromSpec(spec, appsFolder, { replica })` projects a spec into what a node
actually runs: resolved mounts, merged load-balancer routes, and a topologically sorted
startup order. `replica` is required and nullable rather than optional — the declared view
and a specific replica's view differ, and callers must say which they mean.

## Licence

[Blue Oak Model License 1.0.0](./LICENSE)

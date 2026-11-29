# @runonflux/flux-spec-cjs

CommonJS bridge to the ESM flux-spec packages.

```
npm install @runonflux/flux-spec-cjs
```

## Why this exists

`@runonflux/flux-spec`, `-backend` and `-policy` are ESM. A CommonJS codebase can still
reach them, but only through a dynamic `import()` — and every consumer that works this out
for itself ends up writing the same lazily-cached accessor, usually more than once.

This package is that accessor, written once:

```js
const { load } = require('@runonflux/flux-spec-cjs');

const { FluxAppSpecV9, deserializeSpec, PricingEngine } = await load();
```

The four packages it loads — `@runonflux/flux-spec`, `-backend`, `-policy` and `-crypto` — have disjoint export names, so they flatten into one frozen namespace.
The dynamic import runs once; later calls resolve the same object.

## What it is not

It holds no logic of its own — no validation, no policy, no opinions about specs. Anything
consumer-specific belongs in the consumer. If you are writing ESM, skip this package and
import the four directly.

## Licence

[Blue Oak Model License 1.0.0](./LICENSE)

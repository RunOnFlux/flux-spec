# @runonflux/flux-spec

The Flux app specification: schemas, validation, canonicalization, and the v9 spec classes.

This is the package that decides what a Flux app spec *is*. Everything else in the family
builds on it.

```
npm install @runonflux/flux-spec
```

ESM only, Node 24+.

## What it does

```js
import { FluxAppSpecV9 } from '@runonflux/flux-spec';

const spec = FluxAppSpecV9.fromSubmission(blob);  // validates as the network would
spec.contentHash();                                // the identity that gets signed
spec.toCanonical();                                // the exact bytes a signature covers
```

`fromSubmission` is the strict door: it rejects unknown fields, fills defaults, and then
re-checks the result against the canonical schema. A spec that survives it is one the
network will accept.

## Canonical form and why it is exact

A v9 app event signs a **content hash** — SHA-256 over the canonical form — rather than
the JSON it arrived as. That decouples the signature from formatting, but it means every
implementation must agree on the canonical bytes exactly. One differing key order, one
extra field, and the hash differs and the signature will not verify.

`canonicalJson` produces those bytes, and it conforms to **RFC 8785** (JSON
Canonicalization Scheme). Implementing this in another language does not mean reproducing
our rules from prose — any conforming JCS library will do, and several exist. The rules
that are easy to get wrong:

- keys sort **lexicographically by UTF-16 code unit**, so `"10"` comes before `"9"`, and a
  non-BMP key sorts by its leading surrogate. Sorting UTF-8 byte strings gives a different
  answer for keys outside the Basic Multilingual Plane; convert first.
- array order is **preserved**, never sorted
- objects *inside* arrays **are** sorted internally
- numbers serialize per ECMAScript number-to-string, as RFC 8785 requires

The canonical form is built as **text**, never by sorting a map and serializing it
afterwards. In JavaScript a map cannot express this order at all — integer-like keys
enumerate first, in ascending numeric order — and in Go map iteration order is randomised
outright. The ordering has to be applied at the point the bytes are written.

For the same reason the serializer is faithful and never corrective: every key present in
the document is emitted, so anything altered in transit changes the hash. Names that a
document may not use are rejected during validation instead — see `RESERVED_KEY_NAMES` and
`$defs/reservedKeyName` in the schemas.

## Conformance vectors

`vectors/` holds the fixtures an independent implementation should check itself against.
They are published deliberately — implementing this spec in another language should not
require reading this code.

| file | what it pins |
|---|---|
| `vectors/canonicalJson.json` | canonicalization, including the edge rules above. Each case's `expected` is the output **text** — parsing it back into a document would discard the byte order being pinned |
| `vectors/transport.json` | transport-pubkey attestation: real captured messages that must verify against the attestation key the file names |

They are additive: cases are added, never changed, so a conforming implementation stays
conforming.

## Also here

Load balancer providers (`HAProxyHttpLoadBalancer`, `HAProxyTcpLoadBalancer`,
`PowerDnsLoadBalancer`), placement (`Placement`, `Assignment`), constraints
(`SpecConstraintsV9`, `NodeTierV9`), telemetry providers, and the transport crypto
primitives for HPKE submission.

## Licence

[Blue Oak Model License 1.0.0](./LICENSE)

# flux-spec

The Flux application specification, as code.

A Flux app is described by a spec: what containers to run, what resources they need, how
they are reached, where they may be placed. This repository is the authoritative
implementation of that format — the schema, the rules, the canonical form that gets signed,
and the policy that decides whether a spec may be registered and what it costs.

## Packages

| package | what it is |
|---|---|
| [`@runonflux/flux-spec`](packages/spec) | the specification: schemas, validation, canonicalization, v9 classes |
| [`@runonflux/flux-spec-backend`](packages/spec-backend) | legacy versions, encryption, signed events, deployment projection |
| [`@runonflux/flux-spec-crypto`](packages/spec-crypto) | seal and open providers, and signing with an owner's key |
| [`@runonflux/flux-spec-policy`](packages/spec-policy) | pricing engine, feature entitlements, on-chain policy messages |
| [`@runonflux/flux-spec-cli`](packages/cli) | `flux-spec` — inspect, validate, convert and price specs |
| [`@runonflux/flux-spec-cjs`](packages/flux-spec-cjs) | CommonJS bridge for consumers that cannot use ESM |
| [`@runonflux/flux-region-map`](packages/region-map) | the `(country, region name) → ISO 3166-2` table a legacy spec's geolocation is read through |

All ESM, Node 24+, except the CJS bridge.

## Why the canonical form matters

A v9 app event does not sign the JSON it arrived as. It signs a **content hash** — SHA-256
over the spec's canonical form. That decouples the signature from formatting, at the cost
of requiring every implementation to agree on those bytes exactly. A different key order
produces a different hash, and the signature simply will not verify, with nothing to say
why.

That is why the canonicalization rules are published as conformance vectors in
[`packages/spec/vectors`](packages/spec/vectors) rather than left implicit in this code.
Implementing the spec in another language should not require reading JavaScript.

## Implementing against it

Canonicalization conforms to **RFC 8785** (JSON Canonicalization Scheme), so a conforming
JCS library in your language is enough — you do not have to reimplement the rules. Check
yourself against `vectors/canonicalJson.json`; if your output reproduces those cases byte
for byte, your content hashes will match. The rules that catch people out:

- keys sort **lexicographically by UTF-16 code unit** — `"10"` before `"9"`, and a non-BMP
  key sorts by its leading surrogate rather than its code point
- array order is **preserved**, never sorted
- objects *inside* arrays **are** sorted internally
- build the output as **text**; sorting a map and serializing it afterwards does not work
  in any language whose map type reorders or randomises keys

`vectors/transport.json` holds real attestations captured from a live node, each of which
must verify against the attestation public key the file names. `vectors/sessionGrants.json`
pins the session grant formats (grants, request signatures, approvals, delegations, app
instructions) with the verdict a node gives each, and `vectors/fluxdrive-write-texts.json`
the texts signed for FluxDrive writes.

## Development

```sh
npm install
npm test --workspaces --if-present
```

That is the unit tier. There are three more — the repository checks, a chain
replay over every message the network carries, and the install half of the
publication check — and the consumers' own suites. [TESTING.md](TESTING.md) covers
each, and [RELEASING.md](RELEASING.md) says which a release requires.

## Licence

[Blue Oak Model License 1.0.0](LICENSE) — a plain-language permissive licence with an
explicit patent grant, [OSI-approved](https://opensource.org/licenses/BlueOak-1.0.0).

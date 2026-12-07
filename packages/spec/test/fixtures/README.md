# Test fixtures

## Provenance

`production-specs.json` and `production-messages.json` are real app specifications and
signed app-event messages taken from the Flux blockchain. They are a small slice of what
any Flux node serves, unauthenticated, from:

```
https://api.runonflux.io/apps/permanentmessages
https://api.runonflux.io/apps/globalappsspecifications
```

These files hold 64 specs and 38 messages from them, chosen to cover every wire version:

| file | contents |
|---|---|
| `production-specs.json` | v2×2 v3×10 v4×10 v5×3 v6×10 v7×16 v8×13 |
| `production-messages.json` | 3–5 signed events per version, v1 through v8 |
| `synthetic-v9-specs.json` | hand-written v9 specs — not chain data |
| `synthetic-v9-signed.json` | each synthetic spec's signing payload and content hash, pinning the signed form |
| `ed25519-speccheck.json` | the twelve cases of ed25519-speccheck ("Taming the many EdDSAs"): signatures on which Ed25519 implementations disagree |

## What they carry

`production-messages.json` holds real messages exactly as the chain carries them: each one's
hash and owner signature verify, and the suites check both. Its messages are chosen to carry
no credential-like environment values, no contact addresses and no IP addresses beyond
`0.0.0.0` and `127.0.0.1`; one that does is replaced by another real message of the same
version and type, never edited.

`production-specs.json` holds real specifications with credential values in environment
parameters and commands replaced by placeholders of the same length and character classes
(digits `0`, letters `x`/`X`), and contact addresses by `contactN@example.com`. A
specification carries no signature, so its other fields are as the chain produced them,
including the public node addresses some name in `nodes`.

## They are not published to npm

`packages/spec` ships `files: ["src", "schemas", "vectors", "types"]`. The `test/` tree, including
this directory, is not part of the package tarball.

## Refreshing

These are checked in, unlike the much larger full-chain fixtures under
`packages/spec-backend/test/fixtures/`, which are gitignored and fetched on demand with
`npm run fetch-fixtures`. If you re-cut these, keep the version coverage above — several
suites index into specific versions and expect at least one spec of each — and apply the
rules under "What they carry".

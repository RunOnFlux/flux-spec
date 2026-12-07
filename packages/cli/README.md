# @runonflux/flux-spec-cli

Inspect, validate, convert and price Flux app specs from the command line.

```
npx @runonflux/flux-spec-cli spec inspect myapp.json
```

or install it:

```
npm install -g @runonflux/flux-spec-cli
flux-spec --help
```

Node 24+.

## Four command groups

| group | what it works on |
|---|---|
| `spec` | the app specification itself — the payload |
| `event` | the signed message envelope that carries a spec on chain |
| `policy` | pricing, feature entitlements, and on-chain policy messages |
| `ingress` | ingress attestations: where a register or update entered the network |

Every command that reads a document takes a file argument or reads stdin, and every
command but `spec generate`, which prints JSON already, has a `--json` form for scripting.

## The common ones

```sh
flux-spec spec validate myapp.json        # would the network accept this?
flux-spec spec hash myapp.json            # the content hash that gets signed
flux-spec spec convert old.json --height 1700000   # v1-v8 spec to v9
flux-spec spec deployment myapp.json      # what a node would actually run
flux-spec spec generate --profile full --owner <address>   # a valid v9 spec to start from
```

`validate` reports **which** check it ran, because there is more than one question — a
submission by default, or with `--canonical` a blob already in canonical form:

```json
{ "valid": true, "checked": "submission", "errors": [] }
{ "valid": true, "checked": "canonical",  "errors": [] }
```

## Reading a failure

Every validation error is a `code` (which rule failed), a `path` (where), and prose
derived from the code. **Branch on `code`, never on `message`** — the code is the stable
contract, the wording is free to improve.

```console
$ flux-spec spec validate --json broken.json
{
  "valid": false,
  "checked": "submission",
  "failure": "invalid-spec",
  "errors": [
    {
      "path": ["components", "web", "cpu"],
      "code": "OUT_OF_RANGE",
      "field": "components.web.cpu",
      "message": "Must be at most 14",
      "meta": { "comparison": "<=", "limit": 14 },
      "value": 64
    }
  ]
}
```

`path` is an array of segments, so a mount keyed `/etc/nginx/nginx.conf` survives intact
and an array index stays a number. `meta` carries every value the prose interpolates —
read a limit from `meta.limit`, never back out of the English. `field` is `path` rendered
for a human. `value` is the offending input as an input, not as a display string.

`failure` names who has to act, and the exit status says the same thing:

| status | `failure` | meaning |
|---|---|---|
| `0` | — | the check passed |
| `1` | `error` | the tool could not run: unreadable file, unsupported version, a sealed spec |
| `2` | `invalid-spec` | the spec was read and is invalid — yours to fix |
| `3` | `internal-invariant` | flux-spec produced a spec failing its own canonical schema: a bug to report, not a spec to edit |

A status-3 failure puts the library's own entries under `internalErrors`, apart from
anything in `errors`, so a caller never mistakes one for the other.

The text view groups entries by code, under the phrase naming that class of problem:

```console
$ flux-spec spec validate broken.json
✗ v9 — validation failed:
  required fields are missing
    • owner: Required
    • ttl: Required
  field values fall outside their permitted bounds
    • instances: Must be at least 1 (got: -5)
```

## Encrypted apps

An enterprise app's components are ciphertext, and validation is defined over the
cleartext — the network decrypts at its perimeter and validates what comes out. This tool
holds no key, so commands needing the contents decline rather than reporting on the
wrapper alone:

```
$ flux-spec spec validate enterprise-app.json
Cannot validate a sealed spec — decrypt it first
```

`inspect` and `canonical` still work: the metadata and the signable form are both readable.

## Pricing

```sh
flux-spec policy price myapp.json --rates rates.json --modifiers modifiers.json --flux-usd-price-e4 387
```

`--modifiers` is the price-modifier values in force: the network's duration discounts and
instance-count surcharges are read from it. Without it the price has none, and says so.

Figures are USD unless labelled FLUX. The engine prices in microdollars and converts only
the final total at the oracle rate — without `--flux-usd-price-e4` the total is reported in
USD rather than as a FLUX number that would be misleading.

```sh
flux-spec policy decode 036a684e6b00000183   # read an on-chain policy message
```

## Licence

[Blue Oak Model License 1.0.0](./LICENSE)

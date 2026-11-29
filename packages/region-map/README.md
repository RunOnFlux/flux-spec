# @runonflux/flux-region-map

The `(country, region name) → ISO 3166-2` vocabulary that a legacy Flux app
specification's geolocation is read through.

A v1–v8 spec names its regions by name — `Uusimaa`, `Bavaria`. v9 carries
ISO 3166-2 codes. Only this table connects the two, so a consumer
without it cannot express a legacy spec's geo rule in v9's shape, and cannot
answer where such an app may run.

```js
import { regionCodeFor } from '@runonflux/flux-region-map';

regionCodeFor('FI', 'Uusimaa');   // 'FI-18'
regionCodeFor('FI', 'Nowhere');   // null
```

`null` is an ordinary answer, not a failure. A name that maps to nothing leaves
its entry unresolved and the caller decides what to do; a name mapped wrongly
would be worse, because it would answer.

## Why the data lives here

It is static: DB-IP's region names, the other spellings nodes report and a
curated alias table, each paired with its ISO 3166-2 code. A region's *name*
changes far more rarely than the addresses inside it. Every consumer reads this
one table rather than holding a copy.

## Regenerating

Rarely, and not on a schedule — when DB-IP renames a region, or nodes appear in
one the table does not cover. It is regenerated from the DB-IP database and
published as a new version.

## Licence

The code is under the Blue Oak Model License 1.0.0 (`LICENSE`). `data/region-map.json`
is derived from DB-IP City Lite and is under CC BY 4.0: see `NOTICE`. The DB-IP
attribution is a licence condition and travels with the data.

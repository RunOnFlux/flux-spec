# Testing

Every suite in this repository, what it covers, and how to run it.

Five tiers, separated by what they need rather than by what they assert: the unit
suites and the repository checks need nothing, the store tier a MongoDB, the
integration tier a corpus, and the install half of the publication check a network. Each tier down runs in fewer places
and catches something the tier above cannot. The consumers' suites (§5) come after
them.

---

## 1. The unit suites — no network, no fixtures, no node

```sh
npm ci
npm test --workspaces --if-present
```

The unit suites of every package, a few seconds each. This is what CI runs on
every push and what you run while working.

`--fail-zero` is on every one of them: a suite that matches no files exits
non-zero rather than reporting success for having done nothing.

## 2. The repository checks

```sh
npm run check:test-files     # every test file still loads
npm run check:browser-safe   # browser-imported packages use nothing Node-only
npm run check:mutations      # break a listed value or rule, require the suite to notice
npm run verify:publish -- --no-install
```

`check:mutations` breaks each listed value or rule in turn and fails if the suite
still passes: a test that derives its expectation from the value it checks cannot
tell.

`verify:publish` diffs what each package would publish against a committed file
list. `--no-install` is the offline form; see §4 for the other half.

---

## 2a. The store tier — needs MongoDB

```sh
docker run -d --name flux-spec-mongo -p 127.0.0.1:27017:27017 mongo:8.0.20
cd packages/spec-backend
FLUX_SPEC_MONGO_URI=mongodb://127.0.0.1:27017 npm run test:mongo
cd ../.. && FLUX_SPEC_MONGO_URI=mongodb://127.0.0.1:27017 npm run check:mutations -- --suite test:mongo
```

A store that answers through `StorageProvider.aggregate` hands the engine a
MongoDB pipeline, which no in-memory provider runs. `test/mongo/` runs those
stores on MongoDB, in a database of its own that it drops at the end. Without
`FLUX_SPEC_MONGO_URI` the suite FAILS rather than skipping.

`AppStateEvents.writes.test.js`, `heldAndIngress.test.js`,
`orderedWrites.test.js` and `storageChanges.test.js` run on MongoDB the
behaviour the unit tier runs on the in-memory provider
(`test/helpers/*Behaviour.js`, declared once for both): the stores' writes,
reads and sync answers; `replaceNewer`, `addOrSet` and `mergeNewer`; `inc`,
`max`, `startsWith`, `stream` and expiring indexes, through the package's own
MongoDB translations.

`stateEvents.test.js` holds `AppStateEvents` to answers written out: each rule of
the running set, each write and read of the network's data, and the running sync,
every one a scenario stored through the store.

`mergeNewer.test.js` requires that a list of writes run as one read and one
bulkWrite (`toMongoMergeBatch`) leaves the same documents and gives the same
newer-wins answers as the same writes one at a time; `FLUX_SPEC_EQUALITY_SEED`
(default 1) chooses the lists. `storeIndexes.test.js` reads back the indexes
each store declares, as MongoDB builds them.

The entries of `scripts/mutations.mjs` that name `suite: 'test:mongo'` are
checked by `check:mutations -- --suite test:mongo`.

---

## 3. The integration tier — needs the chain corpus

Fixtures are not committed. Fetch them first:

```sh
cd packages/spec-backend && npm run fetch-fixtures
```

That pulls every permanent app message and the current global specs from
`https://api.runonflux.io`. Then:

```sh
cd packages/spec-backend && npm run test:full     # integration only
cd packages/spec-backend && npm run test:all      # unit + integration
```

`FLUX_SPEC_INTEGRATION=1` is the marker, set by those scripts. Two gates enforce
it: each file checks at module load, so an ordinary run never pays the
fixture-parse cost, and `test/integration-gate.cjs` is a root hook that skips
anything under `test/integration/` regardless of the glob mocha was given.

`full-validation.test.js` replays full-chain deserialize, hash and signature
verification over the corpus. Minutes of CPU. A missing fixture is a FAILURE
naming what did not run, not a skip — reaching this tier means the marker was
set, so the run was asked for.

---

## 4. The install half of the publication check

```sh
npm run verify:publish
```

Without `--no-install` it additionally packs each package, installs the tarballs
into a clean project, and imports them as a consumer would. Publishing an ESM
package that cannot be imported is a real failure mode and invisible to a unit
suite, which imports from source.

CI runs this as a second job, so it is covered on every push. Run it by hand
when changing what a package exports or which files it ships.

---

## 5. The consumers

FluxOS, FDM and the DNS manager consume these packages, so a change to a shared
surface needs their suites run as well before it is pushed. Each project documents
how to run its own.

---

## 6. What runs where

| tier | CI | laptop | node |
|---|---|---|---|
| unit suites (§1) | yes, every push | yes | yes |
| repository checks (§2) | yes, every push | yes | yes |
| store tier (§2a) | yes, every push | yes, with a MongoDB | yes |
| integration / chain replay (§3) | nightly, scheduled | yes, after fetching fixtures | yes |
| publish-with-install (§4) | yes, second job | yes | yes |

The chain replay is scheduled rather than per pull request because the corpus
grows daily, so a red can come from a new registration rather than the diff.

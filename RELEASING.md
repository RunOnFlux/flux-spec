# Releasing

Most of what has to be true before publication is checked by `npm test`,
`npm run check:mutations` and `npm run verify:publish`, and CI runs all three on
every push. This file is the part no per-push run covers.

**How to run any suite is in [TESTING.md](TESTING.md).** This file says which of
them a release requires and what answer to want.

## 1. The chain replay

Replays every permanent message on the network: deserialize, serialization
idempotency, `RegisteredSpec` roundtrip, message hashes, every signature, and
the v8→v9 conversion. It is the only thing that compares this library to what
the network actually carries.

It runs nightly in CI against `master`, so before a release the useful question
is whether the last nightly was green and how long ago it ran, not whether to
run it by hand. Run it by hand when the nightly is red, or when a change touches
hashing, canonical form, signature verification or legacy conversion.

**A missing fixture is a failure, not a skip**: a run that reports
`0 passing, N pending` and exits 0 reads as a clean run.

## 2. The consumers

FluxOS, FDM and the DNS manager consume flux-spec, so a schema change can break
all three; run their suites against the change.

## 3. Publishing

Each package has its own version. A release moves only the packages it changes:

1. Bump the version of each package that changed. A package raises its range on a
   sibling (`^<version>`) only when it needs that sibling's new release; every range
   must still accept the sibling's version in the workspace, which the publish
   workflow checks.
2. Regenerate the lock (`npm install --package-lock-only`), commit
   (`chore(release): <package>@<version>, …`) and merge.
3. Sign a tag `<name>@<version>` for each package released, on the merge commit
   (`git tag -s @runonflux/flux-spec@1.2.0 -m @runonflux/flux-spec@1.2.0 <commit>`),
   and push them. GitHub starts no workflow when more than three tags arrive in one
   push; push them three at a time, or run the workflow by hand on the merge commit
   with `stage` set (`gh workflow run publish.yml --ref <tag> -f stage=true`).
4. The workflow stages every package whose version npm does not have yet, and refuses
   to stage anything while one of them has no tag on that commit. Approve each staged
   version on npmjs.com, a package before the packages that require it (the order of
   `PACKAGES` in `.github/workflows/publish.yml`).

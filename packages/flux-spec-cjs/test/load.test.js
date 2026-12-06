// CJS test (node:assert — chai here is v5/ESM). Verifies the bridge exposes the
// combined flux-spec API and caches the dynamic import.
const assert = require('node:assert/strict');
const { load, CONTRACT_VERSION } = require('../src/index.cjs');

describe('flux-spec-cjs bridge', () => {
  it('load() exposes the combined flux-spec API (spec + backend + policy + crypto)', async () => {
    const api = await load();
    assert.equal(typeof api.deserializeSpec, 'function', 'deserializeSpec (backend)');
    assert.equal(typeof api.DeploymentSpec, 'function', 'DeploymentSpec (backend)');
    assert.equal(typeof api.FluxAppSpecV9, 'function', 'FluxAppSpecV9 (spec)');
    assert.equal(typeof api.LoadBalancerProvider, 'function', 'LoadBalancerProvider (spec)');
    assert.equal(typeof api.X25519SealProvider, 'function', 'X25519SealProvider (crypto)');
  });

  it('load() is cached and frozen (same object each call)', async () => {
    const a = await load();
    const b = await load();
    assert.equal(a, b, 'cached — same reference');
    assert.ok(Object.isFrozen(a), 'frozen');
  });

  // The bridge flattens four namespaces into one object, so a name exported by two of
  // them would silently resolve to whichever spread last — a caller would get the wrong
  // function with no error anywhere. Nothing else in the family can detect that: each
  // package's own suite sees only its own exports.
  //
  // A name may appear twice only when both packages export the SAME binding, which is a
  // re-export and cannot shadow anything. Those are listed, so an accidental collision
  // is still a failure rather than something the identity check quietly absorbs.
  it('no name resolves to a different value in the flattened namespace', async () => {
    const [spec, backend, policy, crypto] = await Promise.all([
      import('@runonflux/flux-spec'),
      import('@runonflux/flux-spec-backend'),
      import('@runonflux/flux-spec-policy'),
      import('@runonflux/flux-spec-crypto'),
    ]);

    // -backend and -policy both throw the errors, and -backend's domain classes take a
    // CryptoProvider, open into an OpenedSpec, answer a VIEW_MECHANISM and seal as
    // SealedSpecBase's subclasses, so each re-exports them from -spec. Same binding, so
    // the spread order cannot change what a caller gets.
    const DELIBERATE_REEXPORTS = [
      'CanonicalInvariantError', 'CryptoProvider', 'OpenedSpec', 'SealedSpecBase', 'SealedSpecV9', 'VIEW_MECHANISM', 'ValidationError', 'assertBindsAad',
    ];

    const owner = new Map();
    const shadowed = [];
    const reexported = new Set();
    for (const [pkg, ns] of [['spec', spec], ['backend', backend], ['policy', policy], ['crypto', crypto]]) {
      for (const name of Object.keys(ns)) {
        const prev = owner.get(name);
        if (!prev) { owner.set(name, { pkg, value: ns[name] }); continue; }
        if (prev.value === ns[name]) reexported.add(name);
        else shadowed.push(`${name}: ${prev.pkg} and ${pkg}`);
      }
    }

    assert.deepEqual(shadowed, [], `flattened namespace would shadow: ${shadowed.join(', ')}`);
    assert.deepEqual(
      [...reexported].sort(), DELIBERATE_REEXPORTS,
      'a name is exported by two packages; add it here only if both resolve to one binding',
    );
    assert.ok(!owner.has('CONTRACT_VERSION'), 'the bridge adds CONTRACT_VERSION; no package may also export it');

    // And the flattened object really does carry every name, rather than having lost
    // some to an overwrite that happened to be identical — plus the bridge's own marker.
    const api = await load();
    assert.equal(Object.keys(api).length, owner.size + 1);
  });

  // A consumer pinned to a vendored copy cannot tell a missing export from a stale
  // vendor: the name is simply undefined and fails later as "not a function". The
  // marker is what lets it refuse to start instead, so it has to be readable both
  // synchronously (to check without paying for the dynamic import) and from the
  // flattened namespace, where consumers already destructure.
  it('declares a contract version, on the module and in the namespace', async () => {
    assert.equal(typeof CONTRACT_VERSION, 'number', 'exported synchronously');
    assert.ok(Number.isInteger(CONTRACT_VERSION) && CONTRACT_VERSION >= 1);

    const api = await load();
    assert.equal(api.CONTRACT_VERSION, CONTRACT_VERSION, 'same value both ways');
  });
});

// The bridge is the only place in the family that imports another package by name at
// runtime, and it does so dynamically — so nothing static can see those imports, and
// the monorepo hides a wrong answer completely. A consumer's node_modules resolves
// these from flux-spec's own workspace (node follows the symlink and walks up from the
// real path), which is why removing a consumer's copy of a package changes nothing and
// every suite stays green no matter what any manifest says.
//
// After publication that stops being true: what a registry install puts on disk is
// exactly what `dependencies` names. An import added here without the matching entry
// would resolve everywhere it was developed and nowhere it was installed, and the first
// symptom would be every consumer failing on its first load().
describe('the bridge declares what it imports', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const manifest = require('../package.json');

  const SRC = path.join(__dirname, '..', 'src');

  /** The package name a specifier resolves to: `@scope/name` or `name`. */
  const packageOf = (specifier) => {
    const parts = specifier.split('/');
    return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  };

  // Comments have to go before anything is matched: this package documents its own
  // usage with a `require('@runonflux/flux-spec-cjs')` example in its header, and a
  // scanner that reads it finds the package importing itself. Block comments, and `//`
  // to end of line where it is not part of a `://` URL.
  const stripComments = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  /** Every bare package imported at runtime anywhere under src/. */
  const imported = () => {
    const found = new Set();
    for (const entry of fs.readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const source = stripComments(fs.readFileSync(path.join(entry.parentPath ?? entry.path, entry.name), 'utf8'));
      for (const [, specifier] of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        if (!specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('node:')) {
          found.add(packageOf(specifier));
        }
      }
      for (const [, specifier] of source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        if (!specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('node:')) {
          found.add(packageOf(specifier));
        }
      }
    }
    return found;
  };

  it('every package it imports is in dependencies', () => {
    const declared = new Set(Object.keys(manifest.dependencies || {}));
    const undeclared = [...imported()].filter((name) => !declared.has(name)).sort();
    assert.deepEqual(undeclared, [], `imported but not declared: ${undeclared.join(', ')}`);
  });

  // The other direction, because the set is small and exact: a dependency nobody
  // imports is one a consumer installs for nothing, and usually the residue of an
  // import that moved or went away.
  it('every dependency it declares is imported', () => {
    const found = imported();
    const unused = Object.keys(manifest.dependencies || {}).filter((name) => !found.has(name)).sort();
    assert.deepEqual(unused, [], `declared but never imported: ${unused.join(', ')}`);
  });

  // The imports have to be reachable from an install, not just from the repo: `files`
  // decides what is published, and a runtime-loaded path left out of it passes every
  // test here and throws on the consumer's first require.
  it('publishes the entry point it declares', () => {
    const published = (manifest.files || []).map((f) => f.replace(/\/+$/, ''));
    const entry = manifest.main.replace(/^\.\//, '');
    assert.ok(
      published.some((f) => entry === f || entry.startsWith(`${f}/`)),
      `main (${manifest.main}) is not covered by files: [${published.join(', ')}]`,
    );
  });
});

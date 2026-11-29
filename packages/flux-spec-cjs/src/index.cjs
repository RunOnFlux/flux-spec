// CommonJS consumption bridge for flux-spec.
//
// The flux-spec packages are ESM. CommonJS consumers (FDM, FluxOS) load them
// lazily through this single cached entry instead of each re-deriving the
// dynamic-import accessor. The four packages have disjoint export names, so
// they flatten into one frozen namespace.
//
//   const { load } = require('@runonflux/flux-spec-cjs');
//   const { deserializeSpec, DeploymentSpec } = await load();
//
// Consumer-specific policy (FluxOS's validateGossipSpec, FDM's routing adapter)
// stays in each consumer — this is only the CJS→ESM bridge.

/**
 * Compatibility number for the flattened surface, for consumers deployed against a
 * PINNED copy of these packages rather than a resolved dependency.
 *
 * Such a consumer cannot tell a missing export from a stale copy: destructuring an
 * absent name yields `undefined`, and the fault surfaces later as "<name> is not a
 * function", far from the deployment that caused it and usually mistranslated by
 * whatever catches it — a signature verifier's TypeError reads to every caller as
 * "Invalid signature".
 *
 * Bump this in a release whose flattened surface gains an export a consumer may come
 * to require, or changes or removes one. A consumer asserts the minimum it needs when
 * it loads, and raises that minimum in the same change that starts calling the new
 * export, so a mismatch is caught at startup, by name, rather than at first use.
 */
const CONTRACT_VERSION = 1;

let cache;

/**
 * Lazily import the flux-spec ESM packages and return their combined exports.
 * The dynamic import runs once; later calls resolve the same frozen object.
 * @returns {Promise<Readonly<Object>>}
 */
async function load() {
  if (!cache) {
    const [spec, backend, policy, crypto] = await Promise.all([
      import('@runonflux/flux-spec'),
      import('@runonflux/flux-spec-backend'),
      import('@runonflux/flux-spec-policy'),
      import('@runonflux/flux-spec-crypto'),
    ]);
    cache = Object.freeze({
      ...spec, ...backend, ...policy, ...crypto, CONTRACT_VERSION,
    });
  }
  return cache;
}

module.exports = { load, CONTRACT_VERSION };

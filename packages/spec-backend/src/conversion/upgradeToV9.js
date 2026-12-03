import { fromLegacy } from './fromLegacy.js';
import { inlineStorageRefs } from './storageRefs.js';

/**
 * The upgrade from a v1-v8 spec to a v9 document: each legacy version
 * registers it as its upgrade, and `upgradeDraft()` reaches it from there.
 *
 * @param {import('@runonflux/flux-spec').FluxAppSpecBase} spec - a readable v1-v8 spec
 * @param {import('@runonflux/flux-spec').UpgradeOptions} options
 * @returns {Promise<import('@runonflux/flux-spec').UpgradeResult>}
 */
export async function upgradeToV9(spec, { confirmationHeight, resolveStorageRef }) {
  // Only the v1-v8 versions register this upgrade.
  const legacy = /** @type {import('./fromLegacy.js').LegacySpec} */ (spec);
  const { spec: document, warnings, unresolvedRegions } = fromLegacy(legacy, { confirmationHeight });
  const inlinedSecrets = await inlineStorageRefs(document.components, resolveStorageRef);
  return {
    document, warnings, unresolvedRegions, inlinedSecrets,
  };
}

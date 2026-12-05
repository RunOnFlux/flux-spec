import { fromLegacy } from './fromLegacy.js';
import { inlineStorageRefs } from './storageRefs.js';

/**
 * The upgrade from a v1-v8 spec to a v9 document: each legacy version's
 * `_upgradeDocument`.
 *
 * @param {import('./fromLegacy.js').LegacySpec} spec - a readable v1-v8 spec
 * @param {import('@runonflux/flux-spec').UpgradeOptions} options
 * @returns {Promise<import('@runonflux/flux-spec').UpgradeResult>}
 */
export async function upgradeToV9(spec, { confirmationHeight, resolveStorageRef }) {
  const { spec: document, warnings, unresolvedRegions } = fromLegacy(spec, { confirmationHeight });
  const inlinedSecrets = await inlineStorageRefs(document.components, resolveStorageRef);
  return {
    document, warnings, unresolvedRegions, inlinedSecrets,
  };
}

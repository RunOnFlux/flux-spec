import { fromLegacy } from './fromLegacy.js';
import { inlineStorageRefs } from './storageRefs.js';

/**
 * The upgrade from a v1-v8 spec to a v9 document: each legacy version
 * registers it as its upgrade, and `upgradeDraft()` reaches it from there.
 *
 * @param {import('@runonflux/flux-spec').FluxAppSpecBase} spec - a readable v1-v8 spec
 * @param {{confirmationHeight?: number, resolveStorageRef?: function(string): Promise<*>}} options
 * @returns {Promise<{document: Object, warnings: string[], unresolvedRegions: Array<Object>, inlinedSecrets: boolean}>}
 */
export async function upgradeToV9(spec, { confirmationHeight, resolveStorageRef }) {
  const { spec: document, warnings, unresolvedRegions } = fromLegacy(spec, { confirmationHeight });
  const inlinedSecrets = await inlineStorageRefs(document.components, resolveStorageRef);
  return {
    document, warnings, unresolvedRegions, inlinedSecrets,
  };
}

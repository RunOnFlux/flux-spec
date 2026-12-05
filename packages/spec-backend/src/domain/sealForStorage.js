import { OpenedSpec } from '@runonflux/flux-spec';
import { SealedSpecV9 } from './SealedSpecV9.js';
import { asSealedSpec } from './SealedSpecBase.js';

/**
 * Seal a private spec into its at-rest SealedSpec, drawing the crypto provider
 * from the same registered factory the decrypt side uses. The encode sibling of
 * deserializeSpec — version dispatch and provider sourcing live here in the
 * domain library, never in consumers.
 *
 * The spec is an OpenedSpec: a private spec is readable only inside one, and
 * it seals itself, so its contents reach bytes only as ciphertext.
 *
 * v9+ only: legacy (v8 enterprise) specs arrive already encrypted and are never
 * re-sealed node-side.
 *
 * @param {OpenedSpec} opened - the private spec, readable
 * @returns {Promise<import('./SealedSpecBase.js').SealedSpecBase>}
 */
export async function sealForStorage(opened) {
  if (!(opened instanceof OpenedSpec)) {
    throw new Error('sealForStorage: a private spec is sealed from its OpenedSpec (fromPrivateSubmission on its version class)');
  }
  if (opened.version < 9) {
    throw new Error(
      `sealForStorage: node-side storage encryption is v9+ only (got version ${opened.version}); legacy enterprise specs arrive pre-encrypted`,
    );
  }
  const provider = await SealedSpecV9.createProviderFor(opened.name, opened.owner);
  return asSealedSpec(await opened.seal(provider), 'sealForStorage');
}

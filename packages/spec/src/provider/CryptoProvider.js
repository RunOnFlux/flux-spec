import { brandClass } from '../identity.js';

/**
 * An encrypted payload as a provider seals it; `algorithm` names how.
 * @typedef {{algorithm: string, ciphertext: string, nonce?: string, tag?: string}} EncryptedPayload
 */

/**
 * CryptoProvider — abstract base for encryption/decryption operations.
 *
 * Domain classes (SealedSpecV8, SealedSpecV9) call these methods
 * to encrypt and decrypt spec payloads. The concrete implementation
 * handles the actual cryptography (a node's in production, a test provider
 * in tests).
 *
 * A node and a client both implement it — a node seals storage with its own
 * keys, a client seals a v8 enterprise spec to a node's key — so it
 * lives in this package, which both import, and imports no cryptographic
 * library. Bytes are `Uint8Array`; a Node `Buffer` is one.
 *
 * v8 and v9 use different algorithms and key derivation, but the interface
 * is the same — the implementation handles the version-specific details
 * based on the algorithm field in the encrypted payload.
 *
 * Domain classes never know what crypto backend is underneath.
 *
 * THE AAD IS NOT OPTIONAL WHEN IT IS GIVEN. `encrypt` and `decrypt` take `aad`
 * because v8 has none and v9 does — not because a v9 provider may skip it. An
 * implementation handed one MUST authenticate it on seal and MUST refuse an open
 * whose AAD differs. It carries the cleartext half of a v9 spec: the name, the
 * owner, the ttl, the placement and the resource summary every other node
 * schedules on without decrypting, none of which the owner's signature covers.
 *
 * `assertBindsAad` below is that obligation as something runnable. Run it against
 * your provider in your own test suite.
 */
export class CryptoProvider {
  constructor() {
    if (new.target === CryptoProvider) {
      throw new Error('CryptoProvider is abstract — use a concrete implementation');
    }
  }

  /**
   * Encrypt a plaintext buffer.
   *
   * An implementation that is GIVEN an `aad` MUST authenticate it — see the
   * class docstring. v8 is never given one and has nothing to do.
   *
   * @param {Uint8Array} plaintext - Data to encrypt
   * @param {Uint8Array} [aad] - Additional Authenticated Data (v9 GCM); bind it
   * @returns {Promise<EncryptedPayload>}
   */
  async encrypt(plaintext, aad) {
    throw new Error('Not implemented: encrypt');
  }

  /**
   * Decrypt an encrypted payload.
   *
   * An implementation that is GIVEN an `aad` MUST fail when it is not the one
   * the payload was sealed under.
   *
   * @param {EncryptedPayload} encrypted
   * @param {Uint8Array} [aad] - Additional Authenticated Data (v9 GCM); check it
   * @returns {Promise<Uint8Array>} Decrypted plaintext
   */
  async decrypt(encrypted, aad) {
    throw new Error('Not implemented: decrypt');
  }
}

/**
 * Prove that a provider binds the AAD it is given.
 *
 * Seal known bytes under one AAD; require the same container to open under that
 * AAD and to fail under a different one. Three calls, no key knowledge, and it
 * answers the one question the interface cannot: an `aad` argument is just an
 * argument, and an implementation that drops it returns a container that opens
 * perfectly on any node running the same implementation.
 *
 * For providers, not for documents. `SealedSpecV9` seals its own binding into
 * the payload and checks it on every open, so a spec is safe from a non-binding
 * provider whether or not anyone ran this. What this catches is the provider
 * itself, in the suite of whoever wrote it — which is the only place a provider
 * living in another repository can be caught at all.
 *
 * @param {CryptoProvider} provider
 * @returns {Promise<void>} resolves when the provider binds
 * @throws {Error} naming which half of the obligation it failed
 */
export async function assertBindsAad(provider) {
  if (!(provider instanceof CryptoProvider)) {
    throw new Error('assertBindsAad requires a CryptoProvider instance');
  }
  const utf8 = new TextEncoder();
  const plaintext = utf8.encode('flux-spec aad conformance probe');
  const sealedUnder = utf8.encode('aad-one');
  const somethingElse = utf8.encode('aad-two');
  const name = provider.constructor.name;

  const container = await provider.encrypt(plaintext, sealedUnder);

  // The control. Without it a provider that refuses everything passes the probe
  // below by refusing that too.
  let opened;
  try {
    opened = await provider.decrypt(container, sealedUnder);
  } catch (cause) {
    throw new Error(
      `${name} does not round-trip its own container (${/** @type {?{message?: string}} */ (cause)?.message ?? cause}) — `
      + 'the binding probe would prove nothing against it',
      { cause },
    );
  }
  if (!sameBytes(opened, plaintext)) {
    throw new Error(`${name} does not round-trip its own container — the binding probe would prove nothing`);
  }

  let refused = false;
  try {
    await provider.decrypt(container, somethingElse);
  } catch {
    refused = true;
  }
  if (!refused) {
    throw new Error(
      `${name} opened a container under an AAD it was not sealed under — it does not bind the AAD, `
      + 'so every cleartext field it is asked to authenticate is rewritable',
    );
  }
}

/**
 * @param {Uint8Array} a
 * @param {Uint8Array} b
 * @returns {boolean} whether both hold the same bytes
 */
function sameBytes(a, b) {
  if (!(a instanceof Uint8Array) || a.length !== b.length) return false;
  return a.every((byte, i) => byte === b[i]);
}

brandClass(CryptoProvider, 'CryptoProvider');

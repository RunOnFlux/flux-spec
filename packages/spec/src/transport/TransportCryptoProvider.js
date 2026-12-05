import { brandClass } from '../identity.js';
import { TransportRecipient } from './recipient.js';

/**
 * TransportCryptoProvider — abstract interface for the transport seal/open
 * operations, independent of any concrete crypto library.
 *
 * Mirrors the `CryptoProvider` pattern (storage encryption), but scoped to the
 * transport layer. Callers hand a concrete
 * implementation to whatever code needs to protect an outgoing spec or open an
 * incoming envelope; domain code never touches primitives directly.
 *
 * This interface lives in `@runonflux/flux-spec` rather than `@runonflux/flux-spec-backend`
 * because both ends of the transport channel need it:
 *
 *   - Frontend: protects submissions (HPKE export mode → 32-byte key → local
 *     AES-256-GCM); opens view-direction responses. Typically `hpke-js`.
 *   - Backend: opens submissions (the asymmetric decap by the holder of the
 *     transport key, the bulk AES-256-GCM locally); seals view-direction
 *     responses (HPKE single-shot seal toward the frontend's ephemeral pubkey).
 *
 * Neither the envelope class nor this interface imports a cryptographic
 * library — the "spec is specs" separation stays intact.
 */
export class TransportCryptoProvider {
  constructor() {
    if (new.target === TransportCryptoProvider) {
      throw new Error(
        'TransportCryptoProvider is abstract — use a concrete implementation'
      );
    }
  }

  /**
   * Protect a plaintext toward a recipient, returning a TransportEnvelope.
   *
   * The recipient is a `TransportRecipient` — a key whose voucher has verified
   * (an `AttestedTransportKey` or an `OwnerAuthorizedViewerKey`) — never key
   * bytes. Checked here, once, for every implementation; an implementation
   * provides `sealToKey`.
   *
   * @param {Object} args
   * @param {Uint8Array} args.plaintext - Bytes to encrypt.
   * @param {Uint8Array} args.aad - Additional Authenticated Data.
   * @param {import('./recipient.js').TransportRecipient} args.recipient
   * @param {string} args.info - HPKE `info` parameter (e.g., TRANSPORT_INFO or SPEC_VIEW_INFO).
   * @returns {Promise<import('./TransportEnvelope.js').TransportEnvelope>}
   */
  async seal({ plaintext, aad, recipient, info }) {
    if (!(recipient instanceof TransportRecipient)) {
      throw new Error('TransportCryptoProvider.seal: the recipient must be an AttestedTransportKey or an OwnerAuthorizedViewerKey, not key bytes');
    }
    return this.sealToKey({
      plaintext, aad, publicKey: recipient.publicKey, info,
    });
  }

  /**
   * Seal toward a verified recipient's X25519 public key. Called only by `seal`.
   * Submission-direction implementations use HPKE export mode + local
   * AES-256-GCM (the envelope carries a `nonce`); view-direction implementations
   * use HPKE single-shot seal (no `nonce`).
   *
   * @param {Object} args
   * @param {Uint8Array} args.plaintext
   * @param {Uint8Array} args.aad
   * @param {Uint8Array} args.publicKey - the recipient's 32-byte X25519 key
   * @param {string} args.info
   * @returns {Promise<import('./TransportEnvelope.js').TransportEnvelope>}
   */
  async sealToKey({ plaintext, aad, publicKey, info }) {
    throw new Error('Not implemented: sealToKey');
  }

  /**
   * Open a TransportEnvelope back to plaintext. The provider holds (or can
   * derive) the recipient private key on its own — submission-direction
   * implementations have the holder of the transport key run the decap and run
   * the AES-256-GCM locally; ephemeral implementations keep the session private
   * key in memory.
   *
   * @param {Object} args
   * @param {import('./TransportEnvelope.js').TransportEnvelope} args.envelope
   * @param {Uint8Array} args.aad
   * @param {string} args.info
   * @returns {Promise<Uint8Array>} plaintext
   */
  async open({ envelope, aad, info }) {
    throw new Error('Not implemented: open');
  }
}

brandClass(TransportCryptoProvider, 'TransportCryptoProvider');

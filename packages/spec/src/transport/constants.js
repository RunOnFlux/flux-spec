import { APP_EVENT_TYPE } from '../event/appEventType.js';

/**
 * Transport encryption constants.
 *
 * Centralised here so frontend (seal) and backend (open) never drift. Every
 * value is also a canonical string that appears in the on-wire protocol —
 * changing any of these is a wire-level breaking change and must bump a
 * `_vN` suffix.
 */

/**
 * HPKE suite identifier carried in TransportEnvelope.algorithm. Names the
 * primitives only — both transport legs use the same suite:
 *
 *   KEM  = DHKEM(X25519, HKDF-SHA256)  (IANA kem_id  = 0x0020)
 *   KDF  = HKDF-SHA256                 (IANA kdf_id  = 0x0001)
 *   AEAD = AES-256-GCM                 (IANA aead_id = 0x0002)
 *
 * Submission (frontend → node) uses HPKE in EXPORT mode: the suite agrees a
 * shared secret, `export()` derives a 32-byte symmetric key under
 * TRANSPORT_EXPORT_LABEL, and the spec is AES-256-GCM'd locally — so the
 * envelope carries an explicit `nonce`. View (node → frontend) uses HPKE
 * single-shot seal, which manages its own nonce internally (no envelope nonce).
 *
 * If a new suite is introduced, define a separate constant with a new `_v*`
 * suffix; do not overload this one.
 */
export const TRANSPORT_ALGORITHM = 'HPKE-X25519-HKDF-SHA256-AES256GCM';

/**
 * HPKE `info` parameter for the app-submission direction (frontend → node).
 *
 * Acts as a protocol-wide domain separator inside HPKE's KDF schedule, so a
 * ciphertext sealed under this info cannot be opened under another info
 * even with the same recipient keypair.
 */
export const TRANSPORT_INFO = 'FLUX_APP_TRANSPORT_v1';

// consensus: content-locator-aad-ref
/**
 * The fixed AAD `ref` for a blob-locator-derivation request (frontend → node).
 *
 * The frontend seals the plaintext `contentHash` (the fingerprint the locator
 * scheme hides) toward the node's per-app transport key and POSTs it to derive
 * the blob's locator — the `contentHash` never travels in the clear. This `ref`
 * is the AAD context (via `buildContentTransportAad`) that both sides bind, so a
 * captured locator request can't be opened as a submission part (whose ref is a
 * `sha256:<hex>` blob hash or `manifest:v<n>`) and vice-versa. Frontend (seal)
 * and node (open) MUST use this exact value — that drift-safety is why it lives
 * here, the same reason the manifest's canonical form does.
 */
export const CONTENT_LOCATOR_AAD_REF = 'bloblocator';

/**
 * What a sealed submission is for, bound into its AAD as `type`.
 *
 * A blob sealed for one purpose cannot be opened as another: an image check
 * cannot be replayed as a registration, nor a registration as an update. The
 * register and update values are the message type the owner signs, so the node
 * binds the signed type directly.
 */
export const TRANSPORT_PURPOSE = Object.freeze({
  REGISTER: APP_EVENT_TYPE.REGISTER,
  UPDATE: APP_EVENT_TYPE.UPDATE,
  PREFLIGHT: 'fluxapppreflight',
});

/**
 * HPKE `export()` label for the submission direction (frontend → node).
 *
 * In export mode the sender and the node-side receiver each derive the same
 * 32-byte symmetric key by exporting from their HPKE context under this label;
 * the bulk spec is then AES-256-GCM'd locally on each side. This is DISTINCT
 * from TRANSPORT_INFO above — `info` is the HPKE context domain separator
 * (createSenderContext / OSSL_HPKE setup), while this is the key-derivation
 * label fed to `export()`. They must each match the node-side derivation
 * exactly; a swap silently yields a wrong key and an AEAD auth failure with no
 * other symptom.
 */
export const TRANSPORT_EXPORT_LABEL = 'FLUX_TRANSPORT_v1';

/**
 * HPKE `info` parameter for the spec-view direction (node → frontend).
 *
 * Distinct from TRANSPORT_INFO so a submission-direction ciphertext cannot
 * be replayed as a view-direction response and vice versa.
 */
export const SPEC_VIEW_INFO = 'FLUX_APP_SPEC_VIEW_v1';

/**
 * Domain separator prefix used inside the transport-pubkey attestation
 * message (the message the network attestation key signs).
 *
 * Distinct from the ConfirmedAppEvent attestation format so that a signature
 * valid in one context cannot be replayed in the other — the prefixes
 * give the two messages non-overlapping byte layouts. The same attestation
 * key signs several distinct message types, so each one carries its own
 * prefix.
 */
export const TRANSPORT_ATTEST_DOMAIN = 'FLUX_TRANSPORT_PUBKEY_v1';

/**
 * Recommended freshness window for a transport-pubkey attestation: 24 hours.
 *
 * A recommendation, not a default — `verifyTransportPubkeyAttestation` requires
 * the caller to state a window, so this is something to reach for rather than
 * something anyone gets by saying nothing.
 *
 * Sized against where the check runs. The consumer is a browser, and a browser
 * whose clock is wrong by more than a day cannot complete a TLS handshake in the
 * first place — certificate validity is checked against that same clock — so it
 * could never have reached a node to fetch the attestation. A day is therefore
 * wide enough that no browser able to make the request will trip it, while still
 * meaning a captured attestation is not good indefinitely.
 */
export const TRANSPORT_ATTESTATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Expected byte lengths for validation. Used by TransportEnvelope and the
 * attestation helpers so malformed inputs fail early rather than inside
 * crypto primitives with opaque errors.
 */
export const X25519_PUBKEY_BYTES = 32;
export const ED25519_SIGNATURE_BYTES = 64;
export const ED25519_PUBKEY_BYTES = 32;
export const AES_GCM_TAG_BYTES = 16;
// AES-256-GCM nonce length for the export-mode submission leg. Mirrors the
// node-side aeadCrypto NONCE_BYTES so the envelope `nonce` validates identically
// on both ends of the channel.
export const AES_GCM_NONCE_BYTES = 12;

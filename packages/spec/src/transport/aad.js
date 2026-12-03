import { canonicalJson } from '../canonicalJson.js';
import { utf8ToBytes } from '../bytes.js';
import { TRANSPORT_PURPOSE } from './constants.js';

/**
 * Build the Additional Authenticated Data (AAD) bound to a transport
 * submission's HPKE ciphertext.
 *
 * The AAD cryptographically binds the outer, cleartext submission metadata
 * (`contentHash`, `timestamp`, `type`) to the sealed spec. If any of those
 * fields are modified in transit, HPKE-Open fails with an AEAD error
 * before the backend touches the decrypted payload. Without this binding,
 * a man-in-the-middle who could not decrypt the ciphertext could still
 * tamper with the outer metadata and the backend would act on the
 * tampered values.
 *
 * The frontend constructs this AAD when sealing; the backend reconstructs
 * it byte-for-byte before opening. Byte-level agreement is the whole
 * point — `canonicalJson` guarantees identical bytes regardless of input
 * field order.
 *
 * @param {Object} fields
 * @param {string} fields.contentHash - 64-char lowercase hex SHA-256 over canonical spec.
 * @param {number} fields.timestamp   - Unix milliseconds (ConfirmedAppEvent timestamp field).
 * @param {string} fields.type        - one of TRANSPORT_PURPOSE.
 * @returns {Uint8Array} Canonical UTF-8 bytes of the AAD JSON.
 */
export function buildTransportAad({ contentHash, timestamp, type }) {
  if (typeof contentHash !== 'string' || contentHash.length === 0) {
    throw new Error('buildTransportAad: contentHash must be a non-empty string');
  }
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    throw new Error('buildTransportAad: timestamp must be a finite number');
  }
  if (!/** @type {readonly string[]} */ (Object.values(TRANSPORT_PURPOSE)).includes(type)) {
    throw new Error('buildTransportAad: type must be one of TRANSPORT_PURPOSE');
  }

  return utf8ToBytes(canonicalJson({ contentHash, timestamp, type }));
}

/**
 * Build the AAD bound to a spec-VIEW HPKE ciphertext (backend → frontend
 * direction): the encrypted-spec view and the `appconvert` response both seal
 * the cleartext spec toward the frontend's ephemeral pubkey under the
 * `FLUX_APP_SPEC_VIEW_v1` info string.
 *
 * The AAD binds the cleartext response metadata (`appName`, `timestamp`) to the
 * sealed spec, so tampering with either breaks HPKE-Open before the frontend
 * touches the payload. The backend constructs it when sealing; the frontend
 * reconstructs it byte-for-byte before opening — `canonicalJson` guarantees
 * identical bytes regardless of field order.
 *
 * @param {Object} fields
 * @param {string} fields.appName   - Application name (cleartext in the response).
 * @param {number} fields.timestamp - Unix milliseconds the response was sealed.
 * @returns {Uint8Array} Canonical UTF-8 bytes of the AAD JSON.
 */
export function buildSpecViewAad({ appName, timestamp }) {
  if (typeof appName !== 'string' || appName.length === 0) {
    throw new Error('buildSpecViewAad: appName must be a non-empty string');
  }
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    throw new Error('buildSpecViewAad: timestamp must be a finite number');
  }

  return utf8ToBytes(canonicalJson({ appName, timestamp }));
}

/**
 * Build the AAD bound to a CONTENT transport envelope (frontend → node
 * submission direction): a content app is always encrypted, so every content
 * part — each blob and the manifest — is HPKE-sealed toward the node's per-app
 * transport key exactly like the spec, never sent in the clear.
 *
 * `ref` ties the envelope to the specific content it carries: the blob's plaintext
 * `contentHash` for a blob part, or `manifest:v<version>` for the manifest part. So
 * a captured content envelope can't be replayed for a different app, a different
 * blob, or an older manifest version, and a mislabeled multipart part fails to open
 * (defense in depth over the plaintext sha256 / owner-signature checks). The
 * frontend constructs this when sealing; the node reconstructs it byte-for-byte
 * before opening — `canonicalJson` guarantees identical bytes.
 *
 * @param {Object} fields
 * @param {string} fields.appName   - application name (cleartext; derives the transport key).
 * @param {string} fields.ref       - content reference: a `sha256:<hex>` blob hash or `manifest:v<n>`.
 * @param {number} fields.timestamp - submission timestamp the owner signed under.
 * @returns {Uint8Array} Canonical UTF-8 bytes of the AAD JSON.
 */
export function buildContentTransportAad({ appName, ref, timestamp }) {
  if (typeof appName !== 'string' || appName.length === 0) {
    throw new Error('buildContentTransportAad: appName must be a non-empty string');
  }
  if (typeof ref !== 'string' || ref.length === 0) {
    throw new Error('buildContentTransportAad: ref must be a non-empty string');
  }
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    throw new Error('buildContentTransportAad: timestamp must be a finite number');
  }

  return utf8ToBytes(canonicalJson({ appName, ref, timestamp }));
}

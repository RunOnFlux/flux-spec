import { bytesToBase64 } from '../bytes.js';
import { X25519_PUBKEY_BYTES } from './constants.js';
import { mintOwnerAuthorizedViewerKey } from './recipient.js';

/**
 * A viewer's ephemeral key, authorized by the app's owner.
 *
 * A node opens an encrypted app and seals its cleartext to the key the viewer
 * presents. The owner's login session says who is asking; it does not say which
 * key the answer may go to, and anything that sees the request — a balancer
 * terminating TLS, a relay, a copied session — could otherwise present its own.
 * So the owner signs the key itself, and the node seals only to a key the
 * owner's signature covers.
 *
 * The message is text, because an owner signs with a wallet that signs text:
 *
 *   FLUX_SPEC_VIEW_KEY_v1|<appName>|<base64 X25519 public key>|<unix seconds>
 *
 * It has one reading: an app name and base64 contain no `|`.
 */
export const VIEWER_KEY_DOMAIN = 'FLUX_SPEC_VIEW_KEY_v1';

/**
 * Recommended freshness window for a viewer-key signature: 24 hours, sized like
 * TRANSPORT_ATTESTATION_MAX_AGE_MS against the clock of the browser that signs it.
 * A replay seals the view to the same owner-authorized key, so the window bounds
 * how long a leaked ephemeral private key stays useful, not who can read.
 */
export const VIEWER_KEY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** @param {{appName: string, publicKey: Uint8Array, timestamp: number}} fields */
function assertFields({ appName, publicKey, timestamp }) {
  if (typeof appName !== 'string' || appName === '' || appName.includes('|')) {
    throw new Error('viewer key: appName must be a non-empty string without "|"');
  }
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== X25519_PUBKEY_BYTES) {
    throw new Error(`viewer key: publicKey must be a ${X25519_PUBKEY_BYTES}-byte Uint8Array`);
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new Error('viewer key: timestamp must be positive unix seconds');
  }
}

/**
 * The text the app's owner signs to authorize a viewer key.
 *
 * @param {{appName: string, publicKey: Uint8Array, timestamp: number}} fields
 * @returns {string}
 */
export function buildViewerKeyMessage({ appName, publicKey, timestamp }) {
  assertFields({ appName, publicKey, timestamp });
  return `${VIEWER_KEY_DOMAIN}|${appName}|${bytesToBase64(publicKey)}|${timestamp}`;
}

/**
 * Verify the owner's signature over a viewer key, and answer the key a node may
 * seal the app's view to.
 *
 * @param {Object} fields
 * @param {string} fields.appName
 * @param {string} fields.owner - the app's owner, as its registered spec names it
 * @param {Uint8Array} fields.publicKey - the viewer's 32-byte X25519 key
 * @param {number} fields.timestamp - unix seconds, as signed
 * @param {string} fields.signature - the owner's signature over buildViewerKeyMessage
 * @param {number|null} fields.maxAgeMs - freshness window, or null to skip it. Required.
 * @param {number} [fields.now] - reference time in ms; defaults to Date.now()
 * @param {function(string, string, string): (boolean|Promise<boolean>)} verifyOwnerSignature
 *   (message, owner, signature) — on a node, flux-spec-backend's verifySignature
 * @returns {Promise<import('./recipient.js').OwnerAuthorizedViewerKey|null>}
 *   null when the signature does not verify or is outside the window
 */
export async function authorizeViewerKey(fields, verifyOwnerSignature) {
  if (typeof verifyOwnerSignature !== 'function') {
    throw new Error('authorizeViewerKey: verifyOwnerSignature must be a function');
  }
  const {
    appName, owner, publicKey, timestamp, signature, now,
  } = fields;
  if (!('maxAgeMs' in fields)) {
    throw new Error('authorizeViewerKey: requires an explicit maxAgeMs (null to skip the freshness check)');
  }
  const { maxAgeMs } = fields;
  if (maxAgeMs !== null && (typeof maxAgeMs !== 'number' || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0)) {
    throw new Error('authorizeViewerKey: maxAgeMs must be a positive number or null');
  }
  if (typeof owner !== 'string' || owner === '') throw new Error('authorizeViewerKey: owner must be a non-empty string');
  if (typeof signature !== 'string' || signature === '') return null;

  const message = buildViewerKeyMessage({ appName, publicKey, timestamp });
  if (maxAgeMs !== null) {
    const ageMs = (typeof now === 'number' ? now : Date.now()) - timestamp * 1000;
    if (ageMs > maxAgeMs || ageMs < -maxAgeMs) return null;
  }
  if (await verifyOwnerSignature(message, owner, signature) !== true) return null;
  return mintOwnerAuthorizedViewerKey({
    publicKey, appName, owner, timestamp,
  });
}

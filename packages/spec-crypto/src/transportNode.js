import {
  CipherSuite, DhkemX25519HkdfSha256, HkdfSha256, Aes256Gcm,
} from '@hpke/core';
import { gcm } from '@noble/ciphers/aes.js';
import {
  TransportEnvelope,
  TRANSPORT_ALGORITHM,
  TRANSPORT_INFO,
  TRANSPORT_EXPORT_LABEL,
} from '@runonflux/flux-spec';

const EXPORT_KEY_BYTES = 32;
const encode = (text) => new TextEncoder().encode(text);
const suite = () => new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });

/**
 * The node's side of the v9 transport channel, the counterpart of
 * HpkeTransportProvider's. A submission is opened in two steps, split so the
 * spec's bytes never reach the holder of the transport key:
 *
 *   1. `exportSubmissionKey` — the holder of the node's X25519 transport key
 *      decapsulates the envelope's key and exports the per-submission AES key
 *      under TRANSPORT_EXPORT_LABEL.
 *   2. `openSubmission` — the node opens the AES-256-GCM ciphertext with it.
 *
 * A view goes the other way: `sealView` seals a node's answer to a viewer's
 * key with HPKE single-shot, so the envelope carries no nonce.
 */

/**
 * The per-submission key a sealed submission was encrypted under, as the
 * holder of the transport key derives it.
 *
 * @param {Object} args
 * @param {CryptoKey} args.privateKey - the transport key pair's private half, as the HPKE library holds it
 * @param {Uint8Array} args.encapsulatedKey - the envelope's
 * @returns {Promise<Uint8Array>} 32 bytes
 */
export async function exportSubmissionKey({ privateKey, encapsulatedKey }) {
  if (!(encapsulatedKey instanceof Uint8Array)) {
    throw new Error('exportSubmissionKey: encapsulatedKey must be a Uint8Array');
  }
  const recipient = await suite().createRecipientContext({
    recipientKey: privateKey,
    enc: encapsulatedKey,
    info: encode(TRANSPORT_INFO),
  });
  return new Uint8Array(await recipient.export(encode(TRANSPORT_EXPORT_LABEL), EXPORT_KEY_BYTES));
}

/**
 * Open a sealed submission with its per-submission key.
 *
 * @param {Object} args
 * @param {TransportEnvelope} args.envelope - a submission: it carries a nonce
 * @param {Uint8Array} args.aad - buildTransportAad (or buildContentTransportAad) of the message it is in
 * @param {Uint8Array} args.key - from exportSubmissionKey
 * @returns {Uint8Array} plaintext
 * @throws {Error} when the envelope is a view (no nonce), or does not open under `key` and `aad`
 */
export function openSubmission({ envelope, aad, key }) {
  if (!(envelope instanceof TransportEnvelope)) {
    throw new Error('openSubmission: envelope must be a TransportEnvelope');
  }
  if (envelope.nonce === null) {
    throw new Error('openSubmission: the envelope is a view sealed to a viewer, not a submission');
  }
  try {
    return gcm(key, envelope.nonce, aad).decrypt(envelope.ciphertext);
  } catch (cause) {
    throw new Error('openSubmission: the envelope does not open under this key and aad', { cause });
  }
}

/**
 * Seal a node's answer to a viewer's X25519 key: the view direction.
 *
 * @param {Object} args
 * @param {Uint8Array} args.plaintext
 * @param {Uint8Array} args.aad - buildSpecViewAad of the answer's appName and timestamp
 * @param {Uint8Array} args.publicKey - the viewer's 32-byte key, as its owner signed it
 * @param {string} args.info - SPEC_VIEW_INFO
 * @returns {Promise<TransportEnvelope>} with no nonce
 */
export async function sealView({ plaintext, aad, publicKey, info }) {
  const hpke = suite();
  const sender = await hpke.createSenderContext({
    recipientPublicKey: await hpke.kem.deserializePublicKey(publicKey),
    info: encode(info),
  });
  return new TransportEnvelope({
    algorithm: TRANSPORT_ALGORITHM,
    encapsulatedKey: new Uint8Array(sender.enc),
    ciphertext: new Uint8Array(await sender.seal(plaintext, aad)),
  });
}

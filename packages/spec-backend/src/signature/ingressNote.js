import { ValidationError, CODES } from '@runonflux/flux-spec';
import { USER_AGENT_MAX, FORWARDED_FOR_MAX } from './ingressAttestation.js';
import { seal, unseal, SEAL_PURPOSE } from './ingressSeal.js';
import { asError } from '@runonflux/flux-spec/internal';

/**
 * The ingress note — what an ingress node seals to fluxteam inside an
 * attestation: the source it observed on its own connection, and the headers the
 * client asserted about itself.
 *
 *   { observed: { ip, port }, asserted: { userAgent, forwardedFor } }
 *
 * Exactly these fields. The node, the message hash and the signature live in the
 * signed record around the note, and anyone can seal to the fluxteam public key,
 * so a note carrying anything else was not written by an ingress node. Sealing
 * and opening go through this one definition, so the node that writes a note and
 * the tool that reads one cannot disagree about what it holds.
 */

/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { IngressNote } from './types.js' */

const NOTE_FIELDS = /** @type {const} */ (['observed', 'asserted']);
const OBSERVED_FIELDS = /** @type {const} */ (['ip', 'port']);
const ASSERTED_FIELDS = /** @type {const} */ (['userAgent', 'forwardedFor']);
const ASSERTED_CAPS = { userAgent: USER_AGENT_MAX, forwardedFor: FORWARDED_FOR_MAX };

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Report a value that is not an object holding exactly `allowed`.
 * @template {string} K
 * @param {unknown} value
 * @param {readonly K[]} allowed
 * @param {string[]} path
 * @param {ErrorEntryInput[]} errors - appended to
 * @returns {value is Record<string, unknown> & Partial<Record<K, unknown>>} whether it is an
 *   object, so its fields can be read
 */
function checkFields(value, allowed, path, errors) {
  /** @type {readonly string[]} */
  const names = allowed;
  if (!isPlainObject(value)) {
    errors.push({
      path, code: CODES.WRONG_TYPE, message: `${path.join('.') || 'note'} must be an object`, value,
    });
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!names.includes(key)) {
      errors.push({
        path: [...path, key], code: CODES.UNKNOWN_FIELD, message: `an ingress note never carries ${[...path, key].join('.')}`,
      });
    }
  }
  for (const key of allowed) {
    if (!(key in value)) {
      errors.push({
        path: [...path, key], code: CODES.MISSING_FIELD, message: `an ingress note always carries ${[...path, key].join('.')}`,
      });
    }
  }
  return true;
}

/**
 * Refuse a value that is not an ingress note, naming every field that is wrong.
 *
 * @param {unknown} value - judged whatever its shape
 * @returns {asserts value is IngressNote}
 * @throws {ValidationError} when value is not an ingress note
 */
function assertIngressNote(value) {
  /** @type {ErrorEntryInput[]} */
  const errors = [];
  if (checkFields(value, NOTE_FIELDS, [], errors)) {
    const { observed, asserted } = value;
    if (checkFields(observed, OBSERVED_FIELDS, ['observed'], errors)) {
      if (typeof observed.ip !== 'string' || observed.ip.length === 0) {
        errors.push({
          path: ['observed', 'ip'], code: CODES.WRONG_TYPE, message: 'observed.ip must be a non-empty string', value: observed.ip,
        });
      }
      const { port } = observed;
      if (port !== null && !(typeof port === 'number' && Number.isInteger(port) && port >= 0 && port <= 65535)) {
        errors.push({
          path: ['observed', 'port'], code: CODES.OUT_OF_RANGE, message: 'observed.port must be null or an integer 0-65535', value: port,
        });
      }
    }
    if (checkFields(asserted, ASSERTED_FIELDS, ['asserted'], errors)) {
      for (const key of ASSERTED_FIELDS) {
        const v = asserted[key];
        if (v !== null && !(typeof v === 'string' && v.length > 0 && v.length <= ASSERTED_CAPS[key])) {
          errors.push({
            path: ['asserted', key],
            code: CODES.OUT_OF_RANGE,
            message: `asserted.${key} must be null or a string of 1-${ASSERTED_CAPS[key]} characters`,
          });
        }
      }
    }
  }
  if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * An ingress note, checked: a frozen copy holding exactly the note's fields.
 *
 * @param {unknown} value - judged whatever its shape
 * @returns {Readonly<IngressNote>}
 * @throws {ValidationError} when value is not an ingress note
 */
export function ingressNote(value) {
  assertIngressNote(value);
  const { observed, asserted } = value;
  return Object.freeze({
    observed: Object.freeze({ ip: observed.ip, port: observed.port }),
    asserted: Object.freeze({ userAgent: asserted.userAgent, forwardedFor: asserted.forwardedFor }),
  });
}

/**
 * Seal an ingress note to the fluxteam key.
 *
 * @param {IngressNote} note - the note (checked; see ingressNote)
 * @param {Uint8Array} recipientPublicKey - 32-byte x25519 public key
 * @param {{kid?: string, provider?: import('@runonflux/flux-spec').SealProvider}} [opts] - both required
 * @returns {Promise<import('./types.js').SealedEnvelope>}
 */
export async function sealIngressNote(note, recipientPublicKey, { kid, provider } = {}) {
  return seal(JSON.stringify(ingressNote(note)), recipientPublicKey, { kid, purpose: SEAL_PURPOSE.INGRESS_NOTE, provider });
}

/**
 * Open a sealed ingress note.
 *
 * @param {import('./types.js').SealedEnvelope} sealed - the envelope sealIngressNote produced
 * @param {Uint8Array} recipientPrivateKey - 32-byte x25519 private key
 * @param {{provider?: import('@runonflux/flux-spec').SealProvider|undefined}} [opts] - the provider is required
 * @returns {Promise<Readonly<IngressNote>>}
 * @throws {Error} when the envelope does not open under this key as an ingress note
 * @throws {ValidationError} when what it holds is not an ingress note
 */
export async function openIngressNote(sealed, recipientPrivateKey, { provider } = {}) {
  const bytes = await unseal(sealed, recipientPrivateKey, { purpose: SEAL_PURPOSE.INGRESS_NOTE, provider });
  const text = new TextDecoder().decode(bytes);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new ValidationError([{
      path: [], code: CODES.MALFORMED_ENCODING, message: `the sealed note is not JSON: ${asError(e).message}`,
    }]);
  }
  return ingressNote(parsed);
}

import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';

/**
 * A SHA-256 digest as this library writes it: 64 lowercase hex characters.
 *
 * `FluxAppSpecBase.contentHash()` and `envelopeHash()` both produce exactly
 * this, and everything that concatenates digests without a separator — the
 * attestation payload, the v2 signature payload — depends on the width and the
 * alphabet being fixed. One definition, so the producers and every checker
 * agree by construction.
 */
export const DIGEST_HEX = /^[0-9a-f]{64}$/;

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isDigest(value) {
  return typeof value === 'string' && DIGEST_HEX.test(value);
}

/**
 * Refuse a non-digest where the caller is library code. A TypeError, because a
 * builder handed something that is not a digest is our bug, not the sender's.
 *
 * @param {unknown} value
 * @param {string} name - what the caller called it, for the message
 * @returns {asserts value is string}
 */
export function assertDigest(value, name) {
  if (!isDigest(value)) {
    throw new TypeError(`${name} must be a 64-character lowercase hex SHA-256 digest`);
  }
}

/**
 * Refuse a non-digest `contentHash` where the value arrived on the wire. A
 * ValidationError, because a message whose hash is missing or malformed is the
 * sender's fault and the consumer's answer is to reject it, not to alarm.
 *
 * A v2 signature payload carries the contentHash as text, so an event without
 * one would still sign. For a sealed spec the hash reconcile waits for the
 * decrypt, so an absent or malformed hash is refused here.
 *
 * Three codes for three shapes, so the failure says which. Identity is
 * (code, path), so `MISSING_FIELD` at ['contentHash'] is one failure however
 * many classes raise it.
 *
 * @param {unknown} value
 * @returns {asserts value is string}
 */
export function assertContentHashDigest(value) {
  if (value === undefined || value === null) {
    throw new ValidationError([{
      path: ['contentHash'],
      code: CODES.MISSING_FIELD,
      message: 'contentHash is missing',
    }]);
  }
  if (typeof value !== 'string') {
    throw new ValidationError([{
      path: ['contentHash'],
      code: CODES.WRONG_TYPE,
      message: 'contentHash must be a string',
      meta: { expected: 'string', actual: typeof value },
    }]);
  }
  if (!DIGEST_HEX.test(value)) {
    throw new ValidationError([{
      path: ['contentHash'],
      code: CODES.INVALID_VALUE,
      message: 'contentHash must be a 64-character lowercase hex SHA-256 digest',
      meta: { expectedLength: 64, expectedPattern: DIGEST_HEX.source, length: value.length },
      value,
    }]);
  }
}

/**
 * Refuses a signature that is not a non-empty string: a submission without one
 * is a message no node can attribute.
 *
 * @param {unknown} signature
 * @param {string} owner - the class asking, for the message
 */
export function assertSignature(signature, owner) {
  if (typeof signature !== 'string' || signature === '') {
    throw new TypeError(`${owner}.submission: signature must be a non-empty string`);
  }
}

/**
 * How two things an owner signed for one app rank: by the height at which the
 * signer took the app first, and by the number within that ownership only. A
 * manifest's number is its version, a generation record's its generation. So
 * what a later owner signs outranks anything an earlier owner signed, however
 * large its number, and an owner who holds the app a second time cannot
 * replay what they signed the first time.
 */

/**
 * What one signed thing ranks by: the height its signer took the app from, and
 * its number within that ownership.
 * @typedef {{ownedFrom: number, number: number}} OwnerSignedRank
 */

/**
 * @param {OwnerSignedRank} a
 * @param {OwnerSignedRank} b
 * @returns {number} negative when a ranks below b, positive when above, 0 when equal
 */
export function compareOwnerSigned(a, b) {
  if (a.ownedFrom !== b.ownedFrom) return a.ownedFrom < b.ownedFrom ? -1 : 1;
  if (a.number !== b.number) return a.number < b.number ? -1 : 1;
  return 0;
}

/**
 * @param {OwnerSignedRank} a
 * @param {OwnerSignedRank} b
 * @returns {boolean} whether a ranks strictly above b
 */
export function outranks(a, b) {
  return compareOwnerSigned(a, b) > 0;
}

/**
 * The pair a manifest ranks by.
 *
 * @param {{ownedFrom: number, version: number}} manifest
 * @returns {OwnerSignedRank}
 */
export function manifestRank(manifest) {
  return { ownedFrom: manifest.ownedFrom, number: manifest.version };
}

/**
 * The pair a generation record ranks by.
 *
 * @param {{ownedFrom: number, generation: number}} record
 * @returns {OwnerSignedRank}
 */
export function generationRecordRank(record) {
  return { ownedFrom: record.ownedFrom, number: record.generation };
}

/**
 * Whether a record signed under ownership height `ownedFrom` belongs to an
 * ownership: its height is the ownership's, or the ownership is the app's
 * original one and the height is 0, the height a registration's manifest is
 * signed under before the registration has one.
 *
 * @param {number} ownedFrom - the ownership height the record carries
 * @param {?{from: number, original: boolean}} ownership - the height the owner took the app, and whether it is the app's first ownership
 * @returns {boolean}
 */
export function signedInOwnership(ownedFrom, ownership) {
  if (!ownership || !Number.isInteger(ownedFrom)) return false;
  return ownedFrom === ownership.from || (ownership.original === true && ownedFrom === 0);
}

/**
 * When a record an owner signed is valid for a listed app: the content
 * manifest and the owner generation record, under one rule on every path.
 * Its identity is the app's, and either the listed owner signed it in the
 * listed ownership (signedInOwnership), or its hash is the one the listed
 * spec names.
 *
 * An ownership begins at the height its owner took the app, and a record
 * carries the ownership height it was signed under (`ownedFrom`). An owner
 * who sold the app and took it back holds a new ownership: what they signed
 * in the earlier one stands again only if the spec that returned the app
 * names it. A rewind that undoes a sale restores the ownership it ended, at
 * its own height, and with it the records signed in it.
 *
 * The library cannot see a node's store or verify a signature against a key
 * it does not hold, so the caller brings the facts that need them: whether
 * the listed owner's signature verifies, the height the listed owner took the
 * app and whether that is the app's original ownership, and which hash the
 * listed spec names (the `content` block's manifest, or the `grants` entry for
 * the record's role), null when it names none.
 *
 * @param {{identity: string, hash: string, ownedFrom: number}} signed - the record's identity, hash and ownership height
 * @param {{appIdentity: string, listedOwnerSigned: boolean, ownedFrom: number, original: boolean, namedHash: ?string}} listed
 * @returns {boolean}
 */
export function ownerSignedIsValid(signed, listed) {
  if (!signed || !listed) return false;
  if (typeof signed.identity !== 'string' || signed.identity !== listed.appIdentity) return false;
  if (listed.listedOwnerSigned === true
    && signedInOwnership(signed.ownedFrom, { from: listed.ownedFrom, original: listed.original })) return true;
  return typeof signed.hash === 'string' && signed.hash.length > 0 && signed.hash === listed.namedHash;
}

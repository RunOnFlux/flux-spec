import { CODES } from './errorCodes.js';
import { signedInOwnership } from './ownerSignedValidity.js';
import { GENERATION_ROLES } from './ownerGenerationRecord.js';

/**
 * What an update must name of what stands: the `content` block
 * names the manifest the update stands on, and each `grants` entry the
 * standing generation record of its role, exactly when the owner the spec
 * names did not sign it in that owner's ownership. A sale names everything
 * that stands: the buyer's ownership has not begun, so the buyer has signed
 * nothing in it. A v1-v8 spec names no record; its sale resets the app's
 * records.
 *
 * The library cannot see a node's store or verify a signature against a key
 * it does not hold, so the node brings the facts:
 *
 * - `listed`: the owner the app's row names and the ownership they hold,
 *   `{ owner, from, original }`.
 * - `manifest`: the manifest the update stands on (the one it carries, else
 *   the standing one), or null: `{ hash, slots, ownedFrom, specOwnerSigned }`,
 *   `slots` the names of the slots it holds, `specOwnerSigned` whether its
 *   signature verifies against the owner the spec names.
 * - `records`: the standing generation record of each role, by role:
 *   `{ hash, ownedFrom, specOwnerSigned }`.
 *
 * The node calls it when it takes an update, after refreshing its manifest;
 * the frontend calls standingNames to fill both blocks.
 */

/**
 * The parts of an update's spec these rules read, of any spec version.
 * @typedef {object} StandingSpec
 * @property {number} version
 * @property {string} [owner]
 * @property {?Record<string, {persistentStorage?: ?{getMountsWithContentSlot?: () => Array<{contentSlot: string}>}}>} [components]
 * @property {?{manifest?: ?string}} [content]
 * @property {?Record<string, string>} [grants] - generation record hash by role
 */

/**
 * Something the owner signed that stands: a manifest or a generation record.
 * @typedef {object} StandingSigned
 * @property {string} hash
 * @property {number} ownedFrom - the ownership height it was signed under
 * @property {boolean} specOwnerSigned - its signature verifies against the owner the spec names
 */

/**
 * What stands for the app, as the node knows it.
 * @typedef {object} Standing
 * @property {?{owner: string, from: number, original: boolean}} [listed] - the owner the app's
 *   row names and the ownership they hold
 * @property {?(StandingSigned & {slots?: string[]})} [manifest] - the manifest the update stands on,
 *   `slots` the names of the slots it holds
 * @property {Record<string, ?StandingSigned>} [records] - the standing generation record of each role, by role
 */

const ROLES = [GENERATION_ROLES.MASTER, GENERATION_ROLES.FOUNDER];

/**
 * The slot names a v9 spec's components declare.
 *
 * @param {StandingSpec} spec
 * @returns {string[]}
 */
function declaredSlots(spec) {
  return Object.values(spec.components || {}).flatMap((component) => (
    component.persistentStorage?.getMountsWithContentSlot?.() ?? []
  ).map((mount) => mount.contentSlot));
}

/**
 * Whether the owner the spec names signed a record in the ownership they hold:
 * the listed ownership when the spec names the listed owner, none for a sale.
 *
 * @param {StandingSpec} spec
 * @param {Standing['listed']} listed
 * @param {?StandingSigned | undefined} signed
 * @returns {boolean}
 */
function signedBySpecOwner(spec, listed, signed) {
  if (!signed || signed.specOwnerSigned !== true) return false;
  if (!listed || spec.owner !== listed.owner) return false;
  return signedInOwnership(signed.ownedFrom, { from: listed.from, original: listed.original });
}

const refusal = (/** @type {string} */ message, /** @type {Record<string, unknown>} */ meta) => ({ code: CODES.INVALID_VALUE, message, meta });

/**
 * The `content` and `grants` blocks the spec must carry given what stands.
 *
 * @param {?StandingSpec | undefined} spec - the update, any spec version
 * @param {?Standing | undefined} standing
 * @returns {{content: ?{manifest: string}, grants: ?Record<string, string>}} `grants`: record hash by role
 */
export function standingNames(spec, standing) {
  if (!spec || spec.version < 9) return { content: null, grants: null };
  const { listed, manifest, records = {} } = standing || {};
  const content = declaredSlots(spec).length > 0 && manifest && !signedBySpecOwner(spec, listed, manifest)
    ? { manifest: manifest.hash }
    : null;
  /** @type {Record<string, string>} */
  const grants = {};
  ROLES.forEach((role) => {
    const record = records[role];
    if (record && !signedBySpecOwner(spec, listed, record)) grants[role] = record.hash;
  });
  return { content, grants: Object.keys(grants).length ? grants : null };
}

/**
 * Why an update is refused for what it names of what stands, or null when it
 * names exactly what it must. Content is judged before grants; the first rule
 * broken is named.
 *
 * @param {?StandingSpec | undefined} spec - the update, any spec version
 * @param {?Standing | undefined} standing
 * @returns {?{code: string, message: string, meta: Record<string, unknown>}}
 */
export function standingNamesRefusal(spec, standing) {
  if (!spec) return null;
  const { manifest, records = {} } = standing || {};
  const expected = standingNames(spec, standing);

  const slots = declaredSlots(spec);
  if (slots.length > 0) {
    if (!manifest) {
      return refusal('the app declares content slots and no manifest stands for it', { reason: 'manifest-missing' });
    }
    const held = new Set(manifest.slots || []);
    const missing = slots.filter((slot) => !held.has(slot));
    if (missing.length > 0) {
      return refusal(`the manifest the update stands on does not cover slot ${missing.join(', ')}`, { reason: 'manifest-uncovered', slots: missing });
    }
  }
  const named = spec.content?.manifest ?? null;
  const want = expected.content?.manifest ?? null;
  if (want !== named) {
    if (want === null) {
      return refusal('content names a manifest the owner the spec names signed', { reason: 'content-unneeded', named });
    }
    if (named === null) {
      return refusal(`content must name the manifest the update stands on, ${want}`, { reason: 'content-unnamed', expected: want });
    }
    return refusal(`content names ${named}, not the manifest the update stands on, ${want}`, { reason: 'content-wrong', expected: want, named });
  }

  for (let i = 0; i < ROLES.length; i += 1) {
    const role = ROLES[i];
    const namedGrant = spec.grants?.[role] ?? null;
    const wantGrant = expected.grants?.[role] ?? null;
    if (wantGrant !== namedGrant) {
      if (wantGrant === null) {
        const why = records[role] ? 'the owner the spec names signed' : 'no record stands for';
        return refusal(`grants names a ${role} record ${why}`, { reason: 'grant-unneeded', role, named: namedGrant });
      }
      if (namedGrant === null) {
        return refusal(`grants must name the standing ${role} record, ${wantGrant}`, { reason: 'grant-unnamed', role, expected: wantGrant });
      }
      return refusal(`grants names ${namedGrant} for ${role}, not the standing record, ${wantGrant}`, {
        reason: 'grant-wrong', role, expected: wantGrant, named: namedGrant,
      });
    }
  }
  return null;
}

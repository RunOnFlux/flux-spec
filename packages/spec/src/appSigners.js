import { HeightSchedule } from './Activation.js';
import { isValidSigningIdentity } from './signingIdentity.js';

/**
 * @param {unknown} value
 * @returns {value is readonly string[]}
 */
const isSignerList = (value) => Array.isArray(value) && Object.isFrozen(value) && value.every(isValidSigningIdentity);
const SIGNER_LIST = 'a frozen list of Flux IDs or Ethereum addresses';

/**
 * The Flux support addresses that may sign an update to any app, beside its
 * owner, from the height each list is in force. A later entry replaces the one
 * before it, so an address that keeps signing is named again. Entries are only
 * appended: an edit below the tip changes which signatures the past accepts.
 */
export const APP_SUPPORT_SIGNERS = new HeightSchedule({
  main: [
    { from: 0, value: Object.freeze([]) },
    { from: 1851659, value: Object.freeze(['16iJqiVbHptCx87q6XQwNpKdgEZnFtKcyP']) },
    // consensus: app-support-signers
    { from: 2951000, value: Object.freeze([
      '16iJqiVbHptCx87q6XQwNpKdgEZnFtKcyP',
      '16dNCFf7nR3nx5iwn2RQMBw6KcJXkE3JC1',
      '15c3aH6y9Koq1Dg1rGXE9Ypn5nL2AbSJCu',
      '1NGqYirE4T9wzd1ZcGrw3HjETiuCkt6Sgy',
      '13hNSga7fSDRYiJ1GWvssxPfTStbqP5LWF',
    ]) },
  ],
}, {
  name: 'appSupportSigners', suppliable: true, accepts: isSignerList, accepted: SIGNER_LIST, otherwise: Object.freeze([]),
});

/**
 * The addresses that may sign an update which changes only an app's expiry, on
 * its owner's behalf, from the height each list is in force.
 */
export const APP_EXTEND_SIGNERS = new HeightSchedule({
  // consensus: app-extend-signers
  main: [{ from: 0, value: Object.freeze(['1MCBJn6qsy3YRY2YasdYMYdJcdhy1ev8Rd']) }],
}, {
  name: 'appExtendSigners', suppliable: true, accepts: isSignerList, accepted: SIGNER_LIST, otherwise: Object.freeze([]),
});

/** Milliseconds since the epoch at 2020-01-01, below which no marketplace timestamp falls. */
const MARKETPLACE_EPOCH_MS = Date.UTC(2020, 0, 1);

/**
 * Whether a v1-v8 app's name marks it as a marketplace deployment: the
 * marketplace appended its deployment time in milliseconds, so the name holds a
 * run of digits above 2020-01-01. Frozen with the versions it reads.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function isLegacyMarketplaceName(name) {
  // consensus: legacy-marketplace-name
  return (name.match(/\d+/g) ?? []).some((digits) => Number(digits) > MARKETPLACE_EPOCH_MS);
}

/**
 * Who besides an app's owner may sign an update to it at a height: the support
 * addresses in force, when the app's version lets support sign its updates
 * (`supportMaySignUpdates`).
 *
 * @param {{supportMaySignUpdates(): boolean, chain: import('./Chain.js').Chain}} spec - the update's spec
 * @param {number} height
 * @returns {readonly string[]}
 */
export function appUpdateSigners(spec, height) {
  return spec.supportMaySignUpdates() ? APP_SUPPORT_SIGNERS.at(spec.chain, height) : [];
}

/**
 * Who may sign an update that renews an app without changing it, on its
 * owner's behalf, at a height.
 *
 * @param {import('./Chain.js').Chain} chain
 * @param {number} height
 * @returns {readonly string[]}
 */
export function appRenewalSigners(chain, height) {
  return APP_EXTEND_SIGNERS.at(chain, height);
}

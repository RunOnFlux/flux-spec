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

import { Activation } from './Activation.js';
import { V9_ACTIVATION } from './v9Activation.js';

// consensus: quorum-grant-activation-height
/**
 * The height from which an active-standby app's primary is granted by quorum.
 * Never before v9's height. Unscheduled on every network: until a height is
 * set here the grant plane governs nothing and each node runs its own election.
 */
export const QUORUM_GRANT_ACTIVATION = new Activation({ main: null, labnet: null }, { name: 'quorumGrant', notBefore: V9_ACTIVATION });

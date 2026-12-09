import { Activation } from './Activation.js';

// consensus: v9-activation-height
/**
 * The height v9's rules start at. From it, v9 specifications are accepted, a
 * v1-v8 update is priced against its predecessor, and a lapsed name is held for
 * its last owner. Every message below it is judged as the releases before v9
 * judged it.
 */
export const V9_ACTIVATION = new Activation({ main: 3_223_500, labnet: null }, { name: 'v9' });

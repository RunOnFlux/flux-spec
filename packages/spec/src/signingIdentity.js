import { base58CheckDecode } from './base58.js';

const ETH_ADDRESS = /^0x[a-fA-F0-9]{40}$/;

const P2PKH_PAYLOAD_BYTES = 21;

// A P2PKH payload is 25 bytes and its zero version byte is the leading '1',
// so 34 characters is the ordinary length. Further leading zero bytes are the
// only thing that shortens it, each trading about 1.37 characters for one,
// which puts the floor at 26 - and reaching that floor needs a hash160
// beginning with twenty zero bytes.
const P2PKH_MIN_LENGTH = 26;
const P2PKH_MAX_LENGTH = 34;

/**
 * Whether an identity is one a signature can be verified against - a Flux ID
 * (base58check P2PKH) or an Ethereum address.
 *
 * An owner that is neither can never be signed for. Registration hides this,
 * because there the owner doubles as the verification key and an unsignable
 * one simply fails to verify; an update verifies against the owner already on
 * record, so the incoming value is never used as a key. Accepting one there
 * leaves the app unmanageable by anyone, its own owner included.
 *
 * @param {unknown} identity
 * @returns {identity is string}
 */
export function isValidSigningIdentity(identity) {
  if (!identity || typeof identity !== 'string') return false;

  if (identity.startsWith('0x')) return ETH_ADDRESS.test(identity);

  if (identity[0] !== '1') return false;
  if (identity.length < P2PKH_MIN_LENGTH || identity.length > P2PKH_MAX_LENGTH) return false;

  const payload = base58CheckDecode(identity);

  return payload !== null && payload.length === P2PKH_PAYLOAD_BYTES;
}

import * as PriceMessage from './PriceMessage.js';
import * as RateMessage from './RateMessage.js';
import * as PriceModifierMessage from './PriceModifierMessage.js';
import * as OracleKeyMessage from './OracleKeyMessage.js';
import * as UnclaimedPaymentMessage from './UnclaimedPaymentMessage.js';
import * as PolicyGroupMessage from './PolicyGroupMessage.js';
import { ValidationError, CODES } from '@runonflux/flux-spec';

/**
 * First-byte dispatch to the right soft-fork message parser.
 *
 * FluxOS walks the chain and extracts OP_RETURN payloads from foundation
 * multisig transactions (for most types) or from the scoped oracle key
 * (for RateMessage). Each payload could be one of these formats:
 *
 *   - Legacy `p_` price update: printable ASCII, starts with 'p' (0x70)
 *     followed by '_' (0x5f). Parsed by the existing chainUtilities.js
 *     underscore-string parser in fluxos, not by spec-policy.
 *   - v9 PriceMessage: first byte 0x02. Commodity rates + feature fees.
 *   - v9.x RateMessage: first byte 0x03. FLUX/USD exchange rate.
 *   - v9.x PriceModifierMessage: first byte 0x04. Discount/surcharge parameters.
 *   - v9.x OracleKeyMessage: first byte 0x05. A scoped signing pubkey and its role.
 *   - v9 UnclaimedPaymentMessage: first byte 0x06. The void of a paid app
 *     message whose contents never appeared.
 *   - v9 PolicyGroupMessage: first byte 0x20. Feature gating.
 *
 * This dispatch function is payload-only — it does NOT verify the
 * transaction signer. Signer validation lives at the FluxOS call site
 * (which knows the chain-height context and can query OracleKeyHistory
 * for the effective oracle pubkey, etc). That separation keeps this
 * file a pure function of the byte buffer.
 *
 * Unknown first bytes produce an `{ kind: 'unknown' }` result rather
 * than throwing. This is the forward-compatible path: if a future soft-
 * fork message type is published with a version byte we don't
 * recognize, we log and ignore it rather than crashing the chain
 * walker. Malformed messages (recognized version byte, bad payload)
 * still throw, because they represent a real error worth surfacing.
 *
 * Everything this function and the parsers under it throw on a byte-level
 * verdict is a `ValidationError` — the sender published something we reject.
 * A bare `TypeError` out of here is our own bug (a caller handed it the wrong
 * kind of thing), which is why a chain walker should branch on the class
 * rather than swallowing both.
 */

/**
 * Tag value for a recognized legacy `p_` underscore-string message.
 */
export const LEGACY_PRICE_MESSAGE_FIRST_BYTE = 0x70; // ASCII 'p'

/**
 * Dispatched result envelope.
 *
 * @typedef {Object} DispatchResult
 * @property {'price' | 'rate' | 'price-modifier' | 'oracle-key' | 'unclaimed-payment' | 'policy-group' | 'legacy-price' | 'unknown'} kind
 * @property {Object | null} message
 * @property {number} firstByte
 */

/**
 * Dispatch a raw OP_RETURN payload to the appropriate parser.
 *
 * @param {Uint8Array} bytes - decoded OP_RETURN payload
 * @returns {DispatchResult}
 */
export function dispatch(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('dispatch requires a Uint8Array');
  }
  if (bytes.length === 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: 'dispatch: empty payload',
      meta: { bufferLength: 0, minimumLength: 1 },
    }]);
  }

  const firstByte = bytes[0];

  if (firstByte === PriceMessage.PRICE_MESSAGE_VERSION_BYTE) {
    return {
      kind: 'price',
      message: PriceMessage.parse(bytes),
      firstByte,
    };
  }

  if (firstByte === RateMessage.RATE_MESSAGE_VERSION_BYTE) {
    return {
      kind: 'rate',
      message: RateMessage.parse(bytes),
      firstByte,
    };
  }

  if (firstByte === PriceModifierMessage.PRICE_MODIFIER_VERSION_BYTE) {
    return {
      kind: 'price-modifier',
      message: PriceModifierMessage.parse(bytes),
      firstByte,
    };
  }

  if (firstByte === OracleKeyMessage.ORACLE_KEY_MESSAGE_VERSION_BYTE) {
    return {
      kind: 'oracle-key',
      message: OracleKeyMessage.parse(bytes),
      firstByte,
    };
  }

  if (firstByte === UnclaimedPaymentMessage.UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE) {
    return {
      kind: 'unclaimed-payment',
      message: UnclaimedPaymentMessage.parse(bytes),
      firstByte,
    };
  }

  if (firstByte === PolicyGroupMessage.POLICY_GROUP_VERSION_BYTE) {
    return {
      kind: 'policy-group',
      message: PolicyGroupMessage.parse(bytes),
      firstByte,
    };
  }

  if (firstByte === LEGACY_PRICE_MESSAGE_FIRST_BYTE) {
    return {
      kind: 'legacy-price',
      message: null,
      firstByte,
    };
  }

  return {
    kind: 'unknown',
    message: null,
    firstByte,
  };
}

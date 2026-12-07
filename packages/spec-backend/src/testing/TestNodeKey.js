import { present } from '@runonflux/flux-spec/internal';
import { getPublicKey, signAsync, utils } from '@noble/secp256k1';
import { btcMagicHash, pubkeyToP2PKH } from '../signature/verify.js';

/**
 * TestNodeKey — a throwaway secp256k1 key that signs the way a node signs.
 *
 * A node signs what it broadcasts, an ingress attestation among them, as a
 * Bitcoin signed message under its own key, and every verifier checks that
 * signature against the public key the record names. An app owner's wallet
 * signs the same way, checked against the owner's address. A test that needs a record
 * a verifier accepts needs a key that signs in exactly that form; this is it,
 * built on the digest `verifySignature` checks, so the two cannot drift.
 *
 * Generated fresh, never stored: a test key signs nothing real.
 */
export class TestNodeKey {
  /** @type {Uint8Array} */
  #privateKey;

  /** @returns {TestNodeKey} */
  static generate() {
    return new TestNodeKey(utils.randomSecretKey());
  }

  /** @param {Uint8Array} privateKey - a secp256k1 secret key */
  constructor(privateKey) {
    this.#privateKey = privateKey;
    Object.freeze(this);
  }

  /** The uncompressed public key as hex — the form a record's `node` carries. */
  get publicKey() {
    return Buffer.from(getPublicKey(this.#privateKey, false)).toString('hex');
  }

  /** The P2PKH address of that key — the form an app spec's `owner` carries. */
  get address() {
    return pubkeyToP2PKH(getPublicKey(this.#privateKey, false));
  }

  /**
   * Sign a message as a node does.
   *
   * @param {string} message
   * @returns {Promise<string>} base64 65-byte recoverable signature (uncompressed-key header)
   */
  async sign(message) {
    const recovered = await signAsync(btcMagicHash(message), this.#privateKey, { prehash: false, format: 'recovered' });
    const out = Buffer.alloc(65);
    // A recovered signature is 65 bytes, its recovery id first.
    out[0] = 27 + present(recovered[0], 'the recovery byte of a recovered signature');
    Buffer.from(recovered.subarray(1)).copy(out, 1);
    return out.toString('base64');
  }
}

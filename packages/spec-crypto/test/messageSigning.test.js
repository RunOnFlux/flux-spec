import { expect } from 'chai';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { base58CheckEncode, btcMagicHash } from '@runonflux/flux-spec';
import { signBtcMessage, privateKeyFromWif } from '../src/index.js';

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
/**
 * @param {Uint8Array} key
 * @param {boolean} compressed
 * @param {number} [version]
 */
const wif = (key, compressed, version = 0x80) => base58CheckEncode(
  Uint8Array.from([version, ...key, ...(compressed ? [0x01] : [])]),
);
const decode = (/** @type {string} */ b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

describe('signing a message with an owner key', () => {
  it('reads a WIF, compressed or not', () => {
    expect(privateKeyFromWif(wif(KEY, true))).to.deep.equal({ privateKey: KEY, compressed: true });
    expect(privateKeyFromWif(wif(KEY, false))).to.deep.equal({ privateKey: KEY, compressed: false });
  });

  it('refuses a string that is not a mainnet WIF private key', () => {
    expect(() => privateKeyFromWif(wif(KEY, true, 0xef))).to.throw(/mainnet key/);
    expect(() => privateKeyFromWif(base58CheckEncode(Uint8Array.from([0x80, 1, 2])))).to.throw(/32 bytes/);
    expect(() => privateKeyFromWif('not base58 0OIl')).to.throw(/Not a WIF private key/);
    // @ts-expect-error a caller in plain JavaScript can pass a non-string
    expect(() => privateKeyFromWif(42)).to.throw(TypeError);
  });

  it('signs the protocol digest, recoverably, with the header naming the key form', () => {
    for (const compressed of [true, false]) {
      const signature = decode(signBtcMessage('fluxappregister1{}1700000000000', KEY, { compressed }));
      expect(signature).to.have.length(65);
      const [header] = signature;
      if (header === undefined) throw new Error('an empty signature');
      const recovery = header - 27 - (compressed ? 4 : 0);
      expect(recovery === 0 || recovery === 1, `header ${header}`).to.equal(true);
      const recoverable = Uint8Array.from([recovery, ...signature.subarray(1)]);
      const recovered = secp256k1.recoverPublicKey(recoverable, btcMagicHash('fluxappregister1{}1700000000000'), { prehash: false });
      expect(recovered).to.deep.equal(secp256k1.getPublicKey(KEY, true));
    }
  });

  it('signs one message one way, low-S', () => {
    const a = signBtcMessage('m', KEY);
    expect(signBtcMessage('m', KEY)).to.equal(a);
    expect(signBtcMessage('n', KEY)).to.not.equal(a);
    const s = BigInt(`0x${Buffer.from(decode(a).subarray(33)).toString('hex')}`);
    expect(s <= secp256k1.Point.CURVE().n / 2n).to.equal(true);
  });

  it('refuses a key that is not 32 bytes, and a text with an unpaired surrogate', () => {
    expect(() => signBtcMessage('m', KEY.subarray(1))).to.throw(TypeError);
    expect(() => signBtcMessage('a\ud800', KEY)).to.throw(/unpaired/);
  });
});

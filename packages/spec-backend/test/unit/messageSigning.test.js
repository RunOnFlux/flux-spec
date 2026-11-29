import { expect } from 'chai';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { signBtcMessage } from '@runonflux/flux-spec-crypto';
import { pubkeyToP2PKH, verifyBtcMessage, recoverSigners } from '../../src/signature/verify.js';

// What flux-spec-crypto signs, the verifier every node runs accepts: the two
// halves of one signature format, held to each other.
describe('a message signed by flux-spec-crypto', () => {
  const key = secp256k1.utils.randomSecretKey();
  const message = 'fluxappupdate1{"name":"demo"}1760000000000';

  it('verifies against the signer\'s address, for a compressed or an uncompressed key', async () => {
    for (const compressed of [true, false]) {
      const address = pubkeyToP2PKH(secp256k1.getPublicKey(key, compressed));
      const signature = signBtcMessage(message, key, { compressed });
      expect(await verifyBtcMessage(message, address, signature), String(compressed)).to.equal(true);
      expect(await recoverSigners(message, signature)).to.include(address);
    }
  });

  it('does not verify over another message or for another address', async () => {
    const address = pubkeyToP2PKH(secp256k1.getPublicKey(key, true));
    const signature = signBtcMessage(message, key);
    expect(await verifyBtcMessage(`${message} `, address, signature)).to.equal(false);
    const other = pubkeyToP2PKH(secp256k1.getPublicKey(secp256k1.utils.randomSecretKey(), true));
    expect(await verifyBtcMessage(message, other, signature)).to.equal(false);
  });
});

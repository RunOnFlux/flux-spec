import { assert, expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import crypto from 'node:crypto';
import * as secp from '@noble/secp256k1';
import { secp256k1 as curves } from '@noble/curves/secp256k1.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { ripemd160 as nobleRipemd160 } from '@noble/hashes/legacy.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  nobleCurve, recoverBtcAddress, recoverEthAddress, recoverSigners, signerAddress,
  verifierFromRecovered, verifySignature,
} from '../../src/signature/verify.js';
import { SECP256K1_N } from '../../src/signature/canonical.js';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { authorizeAppEvent, recoverEventSigners } from '../../src/event/authorizeAppEvent.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');

/** @typedef {import('../../src/signature/types.js').RecoveryCurve} RecoveryCurve */

// Signing and address helpers independent of the code under test: an answer
// built with the recovery code itself would prove only that it agrees with
// itself.
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** @param {Buffer} payload */
function base58check(payload) {
  const checksum = crypto.createHash('sha256')
    .update(crypto.createHash('sha256').update(payload).digest()).digest().subarray(0, 4);
  const data = Buffer.concat([payload, checksum]);
  let num = BigInt(`0x${data.toString('hex')}`);
  let out = '';
  while (num > 0n) { out = BASE58[Number(num % 58n)] + out; num /= 58n; }
  for (const b of data) { if (b === 0) out = `1${out}`; else break; }
  return out;
}
/** @param {Uint8Array} pub */
const p2pkh = (pub) => base58check(Buffer.concat([Buffer.from([0]), Buffer.from(nobleRipemd160(nobleSha256(pub)))]));

/** @param {string} message */
function btcMagicHash(message) {
  const msg = Buffer.from(message, 'utf8');
  const prefix = Buffer.from('\x18Bitcoin Signed Message:\n', 'utf8');
  const once = crypto.createHash('sha256').update(Buffer.concat([prefix, Buffer.from([msg.length]), msg])).digest();
  return crypto.createHash('sha256').update(once).digest();
}
/** @param {string} message */
function ethHash(message) {
  const msg = Buffer.from(message, 'utf8');
  return keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${msg.length}`, 'utf8'), msg]));
}

// A second implementation of the curve, from a different library.
/** @type {RecoveryCurve} */
const curvesCurve = {
  recoverPublicKey(signature, recovery, digest, compressed) {
    const recoverable = new Uint8Array(65);
    recoverable[0] = recovery;
    recoverable.set(signature, 1);
    return curves.Signature.fromBytes(recoverable, 'recovered').recoverPublicKey(digest).toBytes(compressed);
  },
};

describe('signer recovery', () => {
  const message = 'fluxappregister1{"name":"recover"}1700000000000';
  /** @type {Uint8Array} */
  let priv;
  /** @type {string} */
  let compressedAddress;
  /** @type {string} */
  let uncompressedAddress;
  /** @type {string} */
  let ethAddress;
  /** @type {string} */
  let pubHex;
  /** @type {string} */
  let btcCompressedSig;
  /** @type {string} */
  let btcUncompressedSig;
  /** @type {string} */
  let ethSig;

  before(() => {
    secp.hashes.hmacSha256 = (key, msg) => hmac(nobleSha256, key, msg);
    priv = secp.utils.randomSecretKey();
    const pubCompressed = secp.getPublicKey(priv, true);
    const pubUncompressed = secp.getPublicKey(priv, false);
    pubHex = Buffer.from(pubCompressed).toString('hex');
    compressedAddress = p2pkh(pubCompressed);
    uncompressedAddress = p2pkh(pubUncompressed);
    ethAddress = `0x${Buffer.from(keccak_256(pubUncompressed.slice(1)).slice(-20)).toString('hex')}`;

    const bsig = secp.sign(btcMagicHash(message), priv, { prehash: false, format: 'recovered' });
    const [bRecovery = 0] = bsig;
    btcCompressedSig = Buffer.concat([Buffer.from([31 + bRecovery]), bsig.slice(1)]).toString('base64');
    btcUncompressedSig = Buffer.concat([Buffer.from([27 + bRecovery]), bsig.slice(1)]).toString('base64');
    const esig = secp.sign(ethHash(message), priv, { prehash: false, format: 'recovered' });
    const [eRecovery = 0] = esig;
    ethSig = `0x${Buffer.concat([esig.slice(1), Buffer.from([27 + eRecovery])]).toString('hex')}`;
  });

  it('recovers a Bitcoin signature to the address of the key in the form its header names', async () => {
    expect(await recoverBtcAddress(message, btcCompressedSig)).to.equal(compressedAddress);
    expect(await recoverBtcAddress(message, btcUncompressedSig)).to.equal(uncompressedAddress);
  });

  it('recovers an Ethereum signature to its lower-case address', async () => {
    expect(await recoverEthAddress(message, ethSig)).to.equal(ethAddress);
  });

  it('recovers a signature under exactly one encoding', async () => {
    expect(await recoverSigners(message, btcCompressedSig)).to.deep.equal([compressedAddress]);
    expect(await recoverSigners(message, ethSig)).to.deep.equal([ethAddress]);
    expect(await recoverSigners(message, 'not a signature')).to.deep.equal([]);
    expect(await recoverSigners('', btcCompressedSig)).to.deep.equal([]);
  });

  it('recovers a different address for a different message', async () => {
    const other = await recoverBtcAddress(`${message}x`, btcCompressedSig);
    expect(other).to.not.equal(null);
    expect(other).to.not.equal(compressedAddress);
  });

  it('recovers a high-S twin only when legacy encoding is allowed', async () => {
    const buf = Buffer.from(btcCompressedSig, 'base64');
    const s = BigInt(`0x${buf.subarray(33).toString('hex')}`);
    const high = Buffer.from((SECP256K1_N - s).toString(16).padStart(64, '0'), 'hex');
    // The twin of s recovers with the other recovery id.
    const [first = 0] = buf;
    const recovery = (first - 27) & 3;
    const header = first - recovery + (recovery ^ 1);
    const twin = Buffer.concat([Buffer.from([header]), buf.subarray(1, 33), high]).toString('base64');
    expect(await recoverBtcAddress(message, twin)).to.equal(null);
    expect(await recoverBtcAddress(message, twin, { allowLegacyEncoding: true })).to.equal(compressedAddress);
  });

  it('runs on the curve it is given', async () => {
    let calls = 0;
    /** @type {RecoveryCurve} */
    const counting = {
      recoverPublicKey(...args) { calls += 1; return nobleCurve.recoverPublicKey(...args); },
    };
    await recoverSigners(message, btcCompressedSig, { curve: counting });
    await recoverSigners(message, ethSig, { curve: counting });
    expect(calls).to.equal(2);

    /** @type {RecoveryCurve} */
    const wrong = { recoverPublicKey: (sig, rec, digest, compressed) => secp.getPublicKey(secp.utils.randomSecretKey(), compressed) };
    expect(await recoverBtcAddress(message, btcCompressedSig, { curve: wrong })).to.not.equal(compressedAddress);
    expect(await recoverEthAddress(message, ethSig, { curve: wrong })).to.not.equal(ethAddress);
  });

  it('answers null when the curve finds no key', async () => {
    /** @type {RecoveryCurve} */
    const failing = { recoverPublicKey: () => { throw new Error('no key'); } };
    expect(await recoverBtcAddress(message, btcCompressedSig, { curve: failing })).to.equal(null);
    expect(await recoverEthAddress(message, ethSig, { curve: failing })).to.equal(null);
  });

  describe('signerAddress', () => {
    it('lower-cases an Ethereum address, converts a public key, keeps a P2PKH address', () => {
      expect(signerAddress(ethAddress.toUpperCase().replace('0X', '0x'))).to.equal(ethAddress);
      expect(signerAddress(pubHex)).to.equal(compressedAddress);
      expect(signerAddress(compressedAddress)).to.equal(compressedAddress);
    });

    it('names no key for what is not an identity', () => {
      expect(signerAddress('')).to.equal(null);
      // @ts-expect-error a caller in plain JavaScript can pass a non-string
      expect(signerAddress(undefined)).to.equal(null);
      expect(signerAddress('z'.repeat(66))).to.equal(null);
    });
  });

  describe('verifierFromRecovered', () => {
    it('accepts exactly the identities whose address was recovered', async () => {
      const verify = verifierFromRecovered([compressedAddress, ethAddress]);
      expect(await verify('ignored', compressedAddress)).to.equal(true);
      expect(await verify('ignored', pubHex)).to.equal(true);
      expect(await verify('ignored', ethAddress.toUpperCase().replace('0X', '0x'))).to.equal(true);
      expect(await verify('ignored', uncompressedAddress)).to.equal(false);
      expect(await verify('ignored', '')).to.equal(false);
    });
  });
});

describe('signer recovery over every production message', () => {
  const all = Object.values(messages).flat();

  it('recovers every message to its owner, and answers as verification does', async () => {
    for (const msg of all) {
      const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
      const { owner } = msg.appSpecifications;
      const recovered = await recoverEventSigners(event, { allowLegacyEncoding: true });
      expect(recovered, event.hash).to.include(signerAddress(owner));

      const direct = await event.verifySignature(verifySignature, [owner]);
      const fromRecovered = await event.verifySignature(verifierFromRecovered(recovered), [owner]);
      expect(fromRecovered.valid, event.hash).to.equal(direct.valid);
    }
  });

  it('recovers the same addresses on a second implementation of the curve', async () => {
    for (const msg of all) {
      const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
      const noble = await recoverEventSigners(event, { allowLegacyEncoding: true });
      const second = await recoverEventSigners(event, { allowLegacyEncoding: true, curve: curvesCurve });
      expect(second, event.hash).to.deep.equal(noble);
    }
  });

  it('authorizes an update by the previous owner from recovered addresses, and no one else', async () => {
    const registration = messages.v8.find((m) => (m.type === 'zelappregister' || m.type === 'fluxappregister'));
    assert.exists(registration, 'the corpus holds a v8 registration');
    const event = ConfirmedAppEventLegacy.deserialize(registration, { chain: Chain.MAIN });
    const { owner } = registration.appSpecifications;
    const verifyFn = verifierFromRecovered(await recoverEventSigners(event, { allowLegacyEncoding: true }));

    expect((await authorizeAppEvent(event, { verifyFn })).valid).to.equal(true);
    const stranger = { ...registration, appSpecifications: { ...registration.appSpecifications, owner: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa' } };
    const strangerEvent = ConfirmedAppEventLegacy.deserialize(stranger, { chain: Chain.MAIN });
    expect((await authorizeAppEvent(strangerEvent, { verifyFn })).valid).to.equal(false);
    expect(owner).to.not.equal('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa');
  });
});

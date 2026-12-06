import { assert, expect } from 'chai';
import { buildSignaturePayload, canonicalJson, Chain } from '@runonflux/flux-spec';
import { buildIngressAttestMessage } from '../../src/signature/ingressAttestation.js';
import { createRequire } from 'module';
import crypto from 'node:crypto';
import * as secp from '@noble/secp256k1';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { ripemd160 as nobleRipemd160 } from '@noble/hashes/legacy.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { verifyBtcMessage, verifyEthMessage, verifySignature } from '../../src/signature/verify.js';
import { SECP256K1_N } from '../../src/signature/canonical.js';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');

// Local signing helpers for the malleability tests. Deliberately independent of
// the verifier's own internals: a twin built with the code under test would
// prove only that the module agrees with itself.
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * The recovery id a recovered-format signature leads with, before r and s.
 * @param {Uint8Array} sig
 */
function recoveryOf(sig) {
  const [recovery] = sig;
  assert.exists(recovery, 'a recovered signature leads with its recovery id');
  return recovery;
}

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

// All four compact-size forms. This is the reference the verifier is measured
// against, so it can sign any length the verifier must check — a reference that
// stops where the subject stops can only agree with it.
/** @param {number} n */
function compactSize(n) {
  if (n < 0xfd) return Buffer.from([n]);
  if (n <= 0xffff) { const b = Buffer.alloc(3); b[0] = 0xfd; b.writeUInt16LE(n, 1); return b; }
  if (n <= 0xffffffff) { const b = Buffer.alloc(5); b[0] = 0xfe; b.writeUInt32LE(n, 1); return b; }
  const b = Buffer.alloc(9); b[0] = 0xff; b.writeBigUInt64LE(BigInt(n), 1); return b;
}

/** @param {string} message */
function btcMagicHash(message) {
  const prefix = Buffer.from('\x18Bitcoin Signed Message:\n', 'utf8');
  const msg = Buffer.from(message, 'utf8');
  const once = crypto.createHash('sha256')
    .update(Buffer.concat([prefix, compactSize(msg.length), msg])).digest();
  return crypto.createHash('sha256').update(once).digest();
}

/** @param {string} message */
function ethProbeHash(message) {
  const msgBytes = Buffer.from(message, 'utf8');
  const preamble = Buffer.from(`\x19Ethereum Signed Message:\n${msgBytes.length}`, 'utf8');
  return keccak_256(Buffer.concat([preamble, msgBytes]));
}

// ── Unit tests ───────────────────────────────────────────────────────

describe('verifyBtcMessage', () => {
  it('returns false for invalid signature', async () => {
    expect(await verifyBtcMessage('hello', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'badsig')).to.be.false;
  });

  it('returns false for empty inputs', async () => {
    expect(await verifyBtcMessage('', '', '')).to.be.false;
  });
});

describe('verifyEthMessage', () => {
  it('returns false for invalid signature', async () => {
    expect(await verifyEthMessage('hello', '0x0000000000000000000000000000000000000000', '0x' + '00'.repeat(65))).to.be.false;
  });
});

describe('verifySignature', () => {
  it('returns false for missing params', async () => {
    expect(await verifySignature('', '', '')).to.be.false;
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(await verifySignature(null, null, null)).to.be.false;
  });

  it('routes ETH addresses to verifyEthMessage', async () => {
    expect(await verifySignature('test', '0xabc', '0x' + '00'.repeat(65))).to.be.false;
  });
});

// ── Signature malleability ───────────────────────────────────────────

describe('signature malleability — one signature, one accepted encoding', () => {
  // The network identifies a message by a hash over its payload AND its
  // signature bytes, so every alternative encoding that still verifies is a
  // second identity for the same signed message — accepted as genuine, not
  // deduplicated against the first, and mintable by anyone who saw it without
  // the owner's key. These build the real twins from a real signature.
  const N = SECP256K1_N;
  /** @type {Uint8Array} */
  let priv;
  /** @type {string} */
  let btcAddress;
  /** @type {string} */
  let ethAddress;
  /** @type {Buffer} */
  let r;
  /** @type {Buffer} */
  let s;
  /** @type {Buffer} */
  let sHigh;
  /** @type {number} */
  let recovery;
  const message = 'fluxappregister-malleability-regression';

  before(async () => {
    secp.hashes.hmacSha256 = (key, msg) => hmac(nobleSha256, key, msg);
    priv = secp.utils.randomSecretKey();

    const pubCompressed = secp.getPublicKey(priv, true);
    const h160 = nobleRipemd160(nobleSha256(pubCompressed));
    btcAddress = base58check(Buffer.concat([Buffer.from([0]), Buffer.from(h160)]));
    ethAddress = `0x${Buffer.from(keccak_256(secp.getPublicKey(priv, false).slice(1)).slice(-20)).toString('hex')}`;

    const sig = secp.sign(btcMagicHash(message), priv, { prehash: false, format: 'recovered' });
    recovery = recoveryOf(sig);
    r = Buffer.from(sig.slice(1, 33));
    s = Buffer.from(sig.slice(33, 65));
    sHigh = Buffer.from((N - BigInt(`0x${s.toString('hex')}`)).toString(16).padStart(64, '0'), 'hex');
  });

  /**
   * @param {number} header
   * @param {Buffer} rr
   * @param {Buffer} ss
   */
  const enc = (header, rr, ss) => Buffer.concat([Buffer.from([header]), rr, ss]).toString('base64');

  it('verifies the signature as produced', async () => {
    expect(await verifyBtcMessage(message, btcAddress, enc(31 + recovery, r, s))).to.be.true;
  });

  it('rejects the same signature under a native-segwit header byte', async () => {
    expect(await verifyBtcMessage(message, btcAddress, enc(39 + recovery, r, s))).to.be.false;
  });

  it('rejects the same signature under a P2SH-segwit header byte', async () => {
    expect(await verifyBtcMessage(message, btcAddress, enc(35 + recovery, r, s))).to.be.false;
  });

  it('rejects the high-S twin', async () => {
    expect(await verifyBtcMessage(message, btcAddress, enc(31 + (recovery ^ 1), r, sHigh))).to.be.false;
  });

  it('rejects the high-S twin under an alternate header byte', async () => {
    expect(await verifyBtcMessage(message, btcAddress, enc(39 + (recovery ^ 1), r, sHigh))).to.be.false;
  });

  it('accepts exactly one of the four encodings', async () => {
    const encodings = [
      enc(31 + recovery, r, s),
      enc(39 + recovery, r, s),
      enc(31 + (recovery ^ 1), r, sHigh),
      enc(39 + (recovery ^ 1), r, sHigh),
    ];
    const results = await Promise.all(
      encodings.map((e) => verifyBtcMessage(message, btcAddress, e)),
    );
    expect(results.filter(Boolean)).to.have.lengthOf(1);
  });

  it('rejects the Ethereum bare-v and high-S twins', async () => {
    const ethHash = ethProbeHash(message);
    const esig = secp.sign(ethHash, priv, { prehash: false, format: 'recovered' });
    const erec = recoveryOf(esig);
    const er = Buffer.from(esig.slice(1, 33));
    const es = Buffer.from(esig.slice(33, 65));
    const eHigh = Buffer.from((N - BigInt(`0x${es.toString('hex')}`)).toString(16).padStart(64, '0'), 'hex');
    /**
     * @param {Buffer} rr
     * @param {Buffer} ss
     * @param {number} v
     */
    const eEnc = (rr, ss, v) => `0x${Buffer.concat([rr, ss, Buffer.from([v])]).toString('hex')}`;

    expect(await verifyEthMessage(message, ethAddress, eEnc(er, es, 27 + erec))).to.be.true;
    expect(await verifyEthMessage(message, ethAddress, eEnc(er, es, erec))).to.be.false;
    expect(await verifyEthMessage(message, ethAddress, eEnc(er, eHigh, 27 + (erec ^ 1)))).to.be.false;
  });
});

// ── The message's own encoding ──────────────────────────────────

// A signature is evidence about a message only while one text has one byte
// string. Two texts sharing a digest means the owner's real signature also
// covers a spec the owner never approved — a different image, a different
// environment — so this is the same class as the signature-encoding rules
// above, one layer down.
//
// The expected digests are literals taken from ethers 5.8.0 and viem 2.55.10,
// which agree with each other digit for digit. Each test signs the LITERAL and
// asks the door about the TEXT, so a digest that drifts from what wallets
// actually sign fails here rather than in the field. Deriving them from the
// module under test would only prove it agrees with itself.
// The surrogate rule guards a door no payload of this library's own reaches:
// every signed text it builds passes through JSON encoding or canonical JSON,
// which escape a lone surrogate to six ASCII characters. This is the property
// the rule's docblock claims, held here for every builder.
describe('every signed text this library builds is well-formed UTF-16', () => {
  const LONE = 'a\ud800b';
  const unpaired = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

  it('the legacy app-message payload', () => {
    const text = buildSignaturePayload('fluxappupdate', 1, { name: 'x', description: LONE }, 1);
    expect(text).to.include('\\ud800');
    expect(unpaired.test(text)).to.equal(false);
  });

  it('canonical JSON', () => {
    const text = canonicalJson({ description: LONE });
    expect(unpaired.test(text)).to.equal(false);
  });

  it('the ingress attestation message', () => {
    const text = buildIngressAttestMessage({ hash: 'a'.repeat(64), observedAt: 1, node: LONE });
    expect(unpaired.test(text)).to.equal(false);
  });

});

describe('one text, one digest — the message is hashed as UTF-8', () => {
  /** @type {Array<[string, string]>} */
  const REFERENCE = [
    ['redis node', '0xa4fa2253e4caa66ff4706771c5a90897f02b5394a99c419704eb16d5158b46fe'],
    ['\u0172edis node', '0xb54ab2215bdf690c5c8d33ccb58d6dd2a29ded7a7452f039b4a28c5be6c95f35'],
    ['fluxappregister-caf\u00e9-\u00fcber', '0x9e3ae1b0dcbf24a13d0a6ffb41c6d0e86977830f12bc0467b4e9ea91cfe02025'],
    ['flux \ud83d\ude80 register', '0x0135597586f8156ce26d6126e2ffc7625391505cec37df361da57b52ff8c4d2c'],
  ];

  /** @type {Uint8Array} */
  let priv;
  /** @type {string} */
  let ethAddress;
  /** @type {string} */
  let btcAddress;

  before(() => {
    secp.hashes.hmacSha256 = (key, msg) => hmac(nobleSha256, key, msg);
    priv = secp.utils.randomSecretKey();
    ethAddress = `0x${Buffer.from(keccak_256(secp.getPublicKey(priv, false).slice(1)).slice(-20)).toString('hex')}`;
    const h160 = nobleRipemd160(nobleSha256(secp.getPublicKey(priv, true)));
    btcAddress = base58check(Buffer.concat([Buffer.from([0]), Buffer.from(h160)]));
  });

  /** @param {string} digestHex */
  const signDigest = (digestHex) => {
    const sig = secp.sign(Buffer.from(digestHex.slice(2), 'hex'), priv, { prehash: false, format: 'recovered' });
    return `0x${Buffer.from(sig.slice(1)).toString('hex')}${(27 + recoveryOf(sig)).toString(16).padStart(2, '0')}`;
  };

  /** @param {number} index */
  const reference = (index) => {
    const row = REFERENCE[index];
    assert.exists(row, `reference row ${index}`);
    return row;
  };

  REFERENCE.forEach(([text, digest]) => {
    it(`verifies ${JSON.stringify(text)} against the digest a wallet produces for it`, async () => {
      expect(await verifyEthMessage(text, ethAddress, signDigest(digest))).to.be.true;
    });
  });

  it('refuses a text that differs only in a character above the byte boundary', async () => {
    // U+0172 sits exactly 0x100 above 'r'. Truncating each character to its low
    // byte would make these two texts one message.
    const signature = signDigest(reference(0)[1]);
    expect(await verifyEthMessage('redis node', ethAddress, signature)).to.be.true;
    expect(await verifyEthMessage('\u0172edis node', ethAddress, signature)).to.be.false;
    expect(await verifyEthMessage('sedis node', ethAddress, signature)).to.be.false;
  });

  it('counts the preamble length in bytes, not characters', async () => {
    // 'caf\u00e9-\u00fcber' is shorter in characters than in bytes; a length taken
    // from the string would sign a different preamble and verify nothing.
    const [text, digest] = reference(2);
    expect(text.length).to.not.equal(Buffer.from(text, 'utf8').length);
    expect(await verifyEthMessage(text, ethAddress, signDigest(digest))).to.be.true;
  });

  it('refuses an unpaired surrogate, which shares a digest with U+FFFD', async () => {
    // This literal is what viem 2.55.10 returns for BOTH 'redis\ufffdnode' and
    // 'redis\ud800node': UTF-8 encoding is lossy on a lone surrogate, so one
    // signature covers two texts. Admitting them would reopen the collision
    // inside a smaller door, and JSON on the wire can carry one — `"\ud800"`
    // parses to exactly that. The well-formed text must still verify, or this
    // asserts a refusal that costs nothing.
    const signature = signDigest('0x7817b5a4661a856121c254792fd61e385f529fc6f7d2e692106ae1ff5553c5cc');
    expect(await verifyEthMessage('redis\ufffdnode', ethAddress, signature)).to.be.true;
    expect(await verifyEthMessage('redis\ud800node', ethAddress, signature)).to.be.false;
    expect(await verifyEthMessage('redis\udc00node', ethAddress, signature)).to.be.false;
  });

  it('applies the rule on the Bitcoin route, which hashes UTF-8 too', async () => {
    const sig = secp.sign(btcMagicHash('redis\ufffdnode'), priv, { prehash: false, format: 'recovered' });
    const signature = Buffer.concat([
      Buffer.from([31 + recoveryOf(sig)]), Buffer.from(sig.slice(1)),
    ]).toString('base64');
    expect(await verifyBtcMessage('redis\ufffdnode', btcAddress, signature)).to.be.true;
    expect(await verifyBtcMessage('redis\ud800node', btcAddress, signature)).to.be.false;
  });

  it('reads a valid surrogate pair', async () => {
    const [pair, digest] = reference(3);
    expect(pair.length).to.be.greaterThan([...pair].length); // a real surrogate pair
    expect(await verifyEthMessage(pair, ethAddress, signDigest(digest))).to.be.true;
  });
});

// ── The two doors ────────────────────────────────────────────────────

// The rules above are the INGRESS door's: they stop a second identity being
// minted for a message that has not been broadcast yet. A message the chain
// already carries is replayed, not admitted, and a node that refuses one
// cannot sync. Messages on chain carry the bare `0/1` spelling of `v`.
//
// What the replay door does NOT relax is anything that decides WHO signed:
// the address-type header, the scalar ranges, and the address comparison all
// still apply. Leniency is about how one signature may be spelled, never about
// which key it belongs to.
describe('the replay door reads what the ingress door refuses', () => {
  const N = SECP256K1_N;
  const LENIENT = { allowLegacyEncoding: true };
  const message = 'fluxappupdate-replay-door';
  /** @type {Uint8Array} */
  let priv;
  /** @type {string} */
  let btcAddress;
  /** @type {string} */
  let ethAddress;
  /** @type {number} */
  let bRec;
  /** @type {Buffer} */
  let bR;
  /** @type {Buffer} */
  let bS;
  /** @type {Buffer} */
  let bSHigh;
  /** @type {number} */
  let eRec;
  /** @type {Buffer} */
  let eR;
  /** @type {Buffer} */
  let eS;
  /** @type {Buffer} */
  let eSHigh;
  const otherBtc = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
  const otherEth = '0x0000000000000000000000000000000000000001';

  /**
   * @param {number} header
   * @param {Buffer} rr
   * @param {Buffer} ss
   */
  const btcEnc = (header, rr, ss) => Buffer.concat([Buffer.from([header]), rr, ss]).toString('base64');
  /**
   * @param {Buffer} rr
   * @param {Buffer} ss
   * @param {number} v
   */
  const ethEnc = (rr, ss, v) => `0x${Buffer.concat([rr, ss, Buffer.from([v])]).toString('hex')}`;
  /** @param {Buffer} ss */
  const twin = (ss) => Buffer.from((N - BigInt(`0x${ss.toString('hex')}`)).toString(16).padStart(64, '0'), 'hex');

  before(async () => {
    secp.hashes.hmacSha256 = (key, msg) => hmac(nobleSha256, key, msg);
    priv = secp.utils.randomSecretKey();
    const pubCompressed = secp.getPublicKey(priv, true);
    btcAddress = base58check(Buffer.concat([Buffer.from([0]), Buffer.from(nobleRipemd160(nobleSha256(pubCompressed)))]));
    ethAddress = `0x${Buffer.from(keccak_256(secp.getPublicKey(priv, false).slice(1)).slice(-20)).toString('hex')}`;

    const bsig = secp.sign(btcMagicHash(message), priv, { prehash: false, format: 'recovered' });
    bRec = recoveryOf(bsig);
    bR = Buffer.from(bsig.slice(1, 33));
    bS = Buffer.from(bsig.slice(33, 65));
    bSHigh = twin(bS);

    const esig = secp.sign(ethProbeHash(message), priv, { prehash: false, format: 'recovered' });
    eRec = recoveryOf(esig);
    eR = Buffer.from(esig.slice(1, 33));
    eS = Buffer.from(esig.slice(33, 65));
    eSHigh = twin(eS);
  });

  it('reads the bare 0/1 spelling of v, which the ingress door refuses', async () => {
    const legacy = ethEnc(eR, eS, eRec);
    expect(await verifyEthMessage(message, ethAddress, legacy)).to.be.false;
    expect(await verifyEthMessage(message, ethAddress, legacy, LENIENT)).to.be.true;
  });

  it('reads the high-S twin on both curves, which the ingress door refuses', async () => {
    const ethTwin = ethEnc(eR, eSHigh, 27 + (eRec ^ 1));
    const btcTwin = btcEnc(31 + (bRec ^ 1), bR, bSHigh);
    expect(await verifyEthMessage(message, ethAddress, ethTwin)).to.be.false;
    expect(await verifyBtcMessage(message, btcAddress, btcTwin)).to.be.false;
    expect(await verifyEthMessage(message, ethAddress, ethTwin, LENIENT)).to.be.true;
    expect(await verifyBtcMessage(message, btcAddress, btcTwin, LENIENT)).to.be.true;
  });

  it('still refuses a segwit header byte, which names a different address type', async () => {
    // Not an encoding of the same claim: masking the type bits away would make a
    // segwit header decode identically to its P2PKH counterpart, which is the
    // second encoding decodeP2pkhHeader exists to prevent. No door relaxes it.
    const segwit = btcEnc(39 + bRec, bR, bS);
    expect(await verifyBtcMessage(message, btcAddress, segwit)).to.be.false;
    expect(await verifyBtcMessage(message, btcAddress, segwit, LENIENT)).to.be.false;
  });

  it('still refuses scalars outside the curve order', async () => {
    const zero = Buffer.alloc(32);
    expect(await verifyBtcMessage(message, btcAddress, btcEnc(31 + bRec, bR, zero), LENIENT)).to.be.false;
    expect(await verifyEthMessage(message, ethAddress, ethEnc(eR, zero, 27 + eRec), LENIENT)).to.be.false;
  });

  it('still refuses a signature presented against another address', async () => {
    // The property leniency must not touch: it widens how a signature may be
    // spelled, never whose it is.
    expect(await verifyBtcMessage(message, otherBtc, btcEnc(31 + bRec, bR, bS), LENIENT)).to.be.false;
    expect(await verifyEthMessage(message, otherEth, ethEnc(eR, eS, eRec), LENIENT)).to.be.false;
  });

  it('refuses a re-spelled signature at ingress and still reads it on replay', async () => {
    // The textual rule, through the function FluxOS actually calls. The bytes
    // are identical in both spellings — a leading space, which is the shape two
    // of the six on-chain messages carry — so what ingress refuses is the
    // spelling and nothing else. Without this, removing the check from
    // verify.js breaks nothing: isCanonicalSignature is a separate door.
    const canonical = btcEnc(31 + bRec, bR, bS);
    const respelled = ` ${canonical}`;

    expect(Buffer.from(respelled, 'base64').equals(Buffer.from(canonical, 'base64')),
      'same signature, different text').to.be.true;
    // the control: the canonical spelling passes the ingress door
    expect(await verifySignature(message, btcAddress, canonical), 'canonical at ingress').to.be.true;
    expect(await verifySignature(message, btcAddress, respelled), 're-spelled at ingress').to.be.false;
    expect(await verifySignature(message, btcAddress, respelled, LENIENT), 're-spelled on replay').to.be.true;
  });

  it('applies the same rule to the two Ethereum spellings', async () => {
    const canonical = ethEnc(eR, eS, 27 + eRec);
    const bare = canonical.slice(2);
    const upper = `0x${canonical.slice(2).toUpperCase()}`;

    expect(await verifySignature(message, ethAddress, canonical), 'canonical at ingress').to.be.true;
    expect(await verifySignature(message, ethAddress, bare), 'bare hex at ingress').to.be.false;
    expect(await verifySignature(message, ethAddress, upper), 'uppercase at ingress').to.be.false;
    expect(await verifySignature(message, ethAddress, bare, LENIENT), 'bare hex on replay').to.be.true;
    expect(await verifySignature(message, ethAddress, upper, LENIENT), 'uppercase on replay').to.be.true;
  });

  it('is opt-in: verifySignature is strict unless the caller names the replay door', async () => {
    const legacyEth = ethEnc(eR, eS, eRec);
    const twinBtc = btcEnc(31 + (bRec ^ 1), bR, bSHigh);
    expect(await verifySignature(message, ethAddress, legacyEth)).to.be.false;
    expect(await verifySignature(message, btcAddress, twinBtc)).to.be.false;
    expect(await verifySignature(message, ethAddress, legacyEth, LENIENT)).to.be.true;
    expect(await verifySignature(message, btcAddress, twinBtc, LENIENT)).to.be.true;
  });
});

// ── Address binding ──────────────────────────────────────────────────

// Every other negative case in this file fails BEFORE the addresses are
// compared: a malformed signature, an empty input and a wrong header byte all
// die in recovery and land in the `catch`. Key recovery does not fail on a
// valid signature presented with the wrong address — it succeeds and recovers a
// different key. So the comparison at the end of verifyBtcMessage and
// verifyEthMessage is the only thing that can reject that case, and this
// exercises it: it is the check that decides who owns an app.
describe('a signature verifies only against the address that produced it', () => {
  const message = 'fluxappregister-address-binding-regression';

  /** A real keypair with its BTC and ETH addresses and a real signature over `message`. */
  const identity = async () => {
    const priv = secp.utils.randomSecretKey();
    const btc = base58check(Buffer.concat([
      Buffer.from([0]),
      Buffer.from(nobleRipemd160(nobleSha256(secp.getPublicKey(priv, true)))),
    ]));
    const eth = `0x${Buffer.from(keccak_256(secp.getPublicKey(priv, false).slice(1)).slice(-20)).toString('hex')}`;

    const bsig = secp.sign(btcMagicHash(message), priv, { prehash: false, format: 'recovered' });
    const btcSig = Buffer.concat([
      Buffer.from([31 + recoveryOf(bsig)]), Buffer.from(bsig.slice(1, 33)), Buffer.from(bsig.slice(33, 65)),
    ]).toString('base64');

    const esig = secp.sign(ethProbeHash(message), priv, { prehash: false, format: 'recovered' });
    const ethSig = `0x${Buffer.concat([
      Buffer.from(esig.slice(1, 33)), Buffer.from(esig.slice(33, 65)), Buffer.from([27 + recoveryOf(esig)]),
    ]).toString('hex')}`;

    return { priv, btc, eth, btcSig, ethSig, pubkeyHex: Buffer.from(secp.getPublicKey(priv, true)).toString('hex') };
  };

  /** @type {Awaited<ReturnType<typeof identity>>} */
  let signer;
  /** @type {Awaited<ReturnType<typeof identity>>} */
  let stranger;

  before(async () => {
    secp.hashes.hmacSha256 = (key, msg) => hmac(nobleSha256, key, msg);
    signer = await identity();
    stranger = await identity();
    // Two distinct identities, or the cross-checks below compare a thing to itself.
    expect(signer.btc).to.not.equal(stranger.btc);
    expect(signer.eth).to.not.equal(stranger.eth);
  });

  it('verifyBtcMessage accepts the signer and rejects another valid address', async () => {
    expect(await verifyBtcMessage(message, signer.btc, signer.btcSig), 'own address').to.be.true;
    expect(await verifyBtcMessage(message, stranger.btc, signer.btcSig), "another owner's address").to.be.false;
  });

  it('verifyEthMessage accepts the signer and rejects another valid address', async () => {
    expect(await verifyEthMessage(message, signer.eth, signer.ethSig), 'own address').to.be.true;
    expect(await verifyEthMessage(message, stranger.eth, signer.ethSig), "another owner's address").to.be.false;
  });

  it('verifySignature carries the binding through both routes', async () => {
    expect(await verifySignature(message, signer.btc, signer.btcSig), 'btc, own').to.be.true;
    expect(await verifySignature(message, stranger.btc, signer.btcSig), 'btc, stranger').to.be.false;
    expect(await verifySignature(message, signer.eth, signer.ethSig), 'eth, own').to.be.true;
    expect(await verifySignature(message, stranger.eth, signer.ethSig), 'eth, stranger').to.be.false;
  });

  // An owner may be recorded as a raw public key rather than an address, which
  // verifySignature converts before comparing (the `length > 36` branch).
  it('binds a pubkey-as-address owner to the key that signed', async () => {
    expect(signer.pubkeyHex).to.have.lengthOf(66); // compressed, so the branch is taken
    expect(await verifySignature(message, signer.pubkeyHex, signer.btcSig), 'own pubkey').to.be.true;
    expect(await verifySignature(message, stranger.pubkeyHex, signer.btcSig), "another owner's pubkey").to.be.false;
  });
});

// ── Production message signature verification ────────────────────────

describe('Real signature verification — all production messages', () => {
  for (const [ver, msgs] of Object.entries(messages)) {
    for (const msg of msgs) {
      const specBlob = msg.appSpecifications;

      it(`${ver} — ${specBlob.name} (sig verified against ${specBlob.owner.slice(0, 12)}...)`, async () => {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });

        const result = await event.verifySignature(verifySignature, [specBlob.owner]);

        expect(
          result.valid,
          `Signature verification FAILED for ${specBlob.name} v${specBlob.version} ` +
          `(owner: ${specBlob.owner})`,
        ).to.be.true;
        expect(result.signer).to.equal(specBlob.owner);
      });
    }
  }
});

describe('the signed-message length prefix', () => {
  // The prefix is inside the digest, so getting it wrong changes the digest and
  // the signature stops verifying. Every compact-size form is encoded, so a
  // message past 65,535 bytes verifies; the legacy wire cap is 1 MB, so such a
  // spec is admissible at both doors.
  /** @type {Uint8Array} */
  let priv;
  /** @type {string} */
  let address;

  before(() => {
    secp.hashes.hmacSha256 = (key, msg) => hmac(nobleSha256, key, msg);
    priv = secp.utils.randomSecretKey();
    const h160 = nobleRipemd160(nobleSha256(secp.getPublicKey(priv, true)));
    address = base58check(Buffer.concat([Buffer.from([0]), Buffer.from(h160)]));
  });

  it('encodes every compact-size form, against the format\'s own vectors', () => {
    // Literals, not a re-derivation: an expectation computed the way the subject
    // computes it agrees with any boundary the subject happens to have.
    /** @type {Array<[number, string]>} */
    const vectors = [
      [0, '00'],
      [252, 'fc'],
      [253, 'fdfd00'],
      [65535, 'fdffff'],
      [65536, 'fe00000100'],
      [4294967295, 'feffffffff'],
      [4294967296, 'ff0000000001000000'],
    ];
    for (const [n, hex] of vectors) {
      expect(compactSize(n).toString('hex'), `compact size of ${n}`).to.equal(hex);
    }
  });

  /** @param {string} message */
  const signFor = (message) => {
    const sig = secp.sign(btcMagicHash(message), priv, { prehash: false, format: 'recovered' });
    return Buffer.concat([
      Buffer.from([31 + recoveryOf(sig)]), Buffer.from(sig.slice(1, 33)), Buffer.from(sig.slice(33, 65)),
    ]).toString('base64');
  };

  // Either side of the 65,535-byte boundary, and well past it. The three below it are the
  // control: without them a verifier that refused everything would satisfy this.
  for (const length of [1_000, 40_325, 65_535, 65_536, 200_000]) {
    it(`verifies a correctly signed message of ${length} bytes`, async () => {
      const message = 'a'.repeat(length);
      expect(await verifyBtcMessage(message, address, signFor(message))).to.be.true;
    });
  }

  it('still refuses a signature over different bytes at those lengths', async () => {
    // The lengths above prove the digest can be computed. This proves it is
    // still the digest that decides: a longer message must not verify under a
    // shorter one's signature just because both now encode.
    const signature = signFor('a'.repeat(65_536));
    expect(await verifyBtcMessage('a'.repeat(65_537), address, signature)).to.be.false;
    expect(await verifyBtcMessage('a'.repeat(65_535), address, signature)).to.be.false;
  });
});

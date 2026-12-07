import { expect } from 'chai';
import {
  SECP256K1_N,
  SECP256K1_HALF_N,
  assertCanonicalRS,
  assertScalarsInRange,
  decodeP2pkhHeader,
  decodeEthV,
  ethRecoveryId,
  isCanonicalSignature,
  canonicalSignatureText,
  assertCanonicalText,
  signatureBytes,
} from '../../src/signature/canonical.js';

/** @param {bigint} n */
const bytes32 = (n) => Uint8Array.from(
  (n.toString(16).padStart(64, '0').match(/../g) ?? []).map((b) => parseInt(b, 16)),
);

const ONE = bytes32(1n);

/**
 * The curve order and its half, written out rather than imported.
 *
 * A test that used the module's own constants would move with them, so the
 * boundary is held to the published values — secp256k1's order from SEC 2
 * §2.4.1, and its half, which is the low-S bound BIP 62 and EIP-2 both state.
 */
const N_LITERAL = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
const HALF_N_LITERAL = BigInt('0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0');
/**
 * @param {number} header
 * @param {Uint8Array} r
 * @param {Uint8Array} s
 */
const btcSig = (header, r, s) => Buffer.concat(
  [Buffer.from([header]), Buffer.from(r), Buffer.from(s)],
).toString('base64');
/**
 * @param {Uint8Array} r
 * @param {Uint8Array} s
 * @param {number} v
 */
const ethSig = (r, s, v) => `0x${Buffer.concat(
  [Buffer.from(r), Buffer.from(s), Buffer.from([v])],
).toString('hex')}`;

describe('canonical signature form', () => {
  describe('the curve constants themselves', () => {
    it('are the published secp256k1 values, not whatever the module computed', () => {
      expect(SECP256K1_N, 'curve order (SEC 2 §2.4.1)').to.equal(N_LITERAL);
      expect(SECP256K1_HALF_N, 'low-S bound (BIP 62, EIP-2)').to.equal(HALF_N_LITERAL);
    });

    it('the half is the half, computed independently of the module', () => {
      expect(HALF_N_LITERAL).to.equal(N_LITERAL / 2n);
    });
  });

  describe('assertCanonicalRS', () => {
    it('accepts a low-S signature', () => {
      expect(() => assertCanonicalRS(ONE, ONE)).to.not.throw();
    });

    it('accepts S exactly at n/2 — the boundary is inclusive, as BIP 62 defines it', () => {
      expect(() => assertCanonicalRS(ONE, bytes32(HALF_N_LITERAL))).to.not.throw();
    });

    it('rejects S one above n/2', () => {
      expect(() => assertCanonicalRS(ONE, bytes32(HALF_N_LITERAL + 1n)))
        .to.throw(/high S value/);
    });

    it('rejects the high-S twin of a valid signature', () => {
      // The malleable partner: (r, n - s) verifies for the same key and message.
      expect(() => assertCanonicalRS(ONE, bytes32(N_LITERAL - 1n))).to.throw(/high S value/);
    });

    it('rejects S of zero', () => {
      expect(() => assertCanonicalRS(ONE, bytes32(0n))).to.throw(/S out of range/);
    });

    it('rejects S equal to the curve order', () => {
      expect(() => assertCanonicalRS(ONE, bytes32(N_LITERAL))).to.throw(/S out of range/);
    });

    it('rejects R of zero', () => {
      expect(() => assertCanonicalRS(bytes32(0n), ONE)).to.throw(/R out of range/);
    });

    it('rejects R equal to the curve order', () => {
      expect(() => assertCanonicalRS(bytes32(SECP256K1_N), ONE)).to.throw(/R out of range/);
    });

    it('accepts R just below the curve order', () => {
      expect(() => assertCanonicalRS(bytes32(SECP256K1_N - 1n), ONE)).to.not.throw();
    });

    it('rejects scalars that are not 32 bytes', () => {
      expect(() => assertCanonicalRS(new Uint8Array(31), ONE)).to.throw(/32 bytes/);
      expect(() => assertCanonicalRS(ONE, new Uint8Array(33))).to.throw(/32 bytes/);
    });
  });

  describe('decodeP2pkhHeader', () => {
    it('decodes the four uncompressed P2PKH headers', () => {
      for (let i = 0; i < 4; i += 1) {
        expect(decodeP2pkhHeader(27 + i)).to.eql({ recovery: i, compressed: false });
      }
    });

    it('decodes the four compressed P2PKH headers', () => {
      for (let i = 0; i < 4; i += 1) {
        expect(decodeP2pkhHeader(31 + i)).to.eql({ recovery: i, compressed: true });
      }
    });

    it('rejects the P2SH-P2WPKH headers (35-38)', () => {
      // These assert a segwit address: masking the type bits away would make
      // them decode identically to their P2PKH counterparts, so one (r,s) would
      // verify under two different leading bytes.
      for (let h = 35; h <= 38; h += 1) {
        expect(() => decodeP2pkhHeader(h), `header ${h}`).to.throw(/not a P2PKH header/);
      }
    });

    it('rejects the native segwit headers (39-42)', () => {
      for (let h = 39; h <= 42; h += 1) {
        expect(() => decodeP2pkhHeader(h), `header ${h}`).to.throw(/not a P2PKH header/);
      }
    });

    it('rejects headers outside the range entirely', () => {
      for (const h of [0, 26, 43, 255]) {
        expect(() => decodeP2pkhHeader(h), `header ${h}`).to.throw(/not a P2PKH header/);
      }
    });

    it('rejects a non-integer header', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-number
      expect(() => decodeP2pkhHeader(undefined)).to.throw(/not a P2PKH header/);
      expect(() => decodeP2pkhHeader(31.5)).to.throw(/not a P2PKH header/);
    });
  });

  describe('decodeEthV', () => {
    it('decodes 27 and 28', () => {
      expect(decodeEthV(27)).to.equal(0);
      expect(decodeEthV(28)).to.equal(1);
    });

    it('rejects the bare 0/1 spelling — a second encoding of the same recovery id', () => {
      expect(() => decodeEthV(0)).to.throw(/must be 27 or 28/);
      expect(() => decodeEthV(1)).to.throw(/must be 27 or 28/);
    });

    it('rejects other v values', () => {
      for (const v of [26, 29, 35, 36, 255]) {
        expect(() => decodeEthV(v), `v ${v}`).to.throw(/must be 27 or 28/);
      }
    });
  });

  describe('assertScalarsInRange — what the replay door still applies', () => {
    // The half of assertCanonicalRS that is about validity rather than
    // encoding: a scalar outside the curve order names no point, so no key can
    // be recovered from it. Both doors apply it.
    it('accepts the high-S twin, which is a valid signature in the other spelling', () => {
      expect(() => assertScalarsInRange(ONE, bytes32(HALF_N_LITERAL + 1n))).to.not.throw();
      expect(() => assertScalarsInRange(ONE, bytes32(N_LITERAL - 1n))).to.not.throw();
    });

    it('rejects zero and the curve order itself, on either scalar', () => {
      expect(() => assertScalarsInRange(ONE, bytes32(0n))).to.throw(/S out of range/);
      expect(() => assertScalarsInRange(bytes32(0n), ONE)).to.throw(/R out of range/);
      expect(() => assertScalarsInRange(ONE, bytes32(N_LITERAL))).to.throw(/S out of range/);
      expect(() => assertScalarsInRange(bytes32(N_LITERAL), ONE)).to.throw(/R out of range/);
    });

    it('rejects scalars that are not 32 bytes', () => {
      expect(() => assertScalarsInRange(new Uint8Array(31), ONE)).to.throw(/32 bytes/);
    });
  });

  describe('ethRecoveryId — the replay door\'s reader', () => {
    it('reads both spellings to the same recovery id', () => {
      expect(ethRecoveryId(27)).to.equal(0);
      expect(ethRecoveryId(0)).to.equal(0);
      expect(ethRecoveryId(28)).to.equal(1);
      expect(ethRecoveryId(1)).to.equal(1);
    });

    it('is wider than decodeEthV by exactly the two legacy values', () => {
      // Stated as a relationship rather than a list, so a v value added to one
      // and not the other cannot pass unnoticed.
      const readable = [];
      const canonical = [];
      for (let v = 0; v <= 255; v += 1) {
        try { ethRecoveryId(v); readable.push(v); } catch { /* not readable */ }
        try { decodeEthV(v); canonical.push(v); } catch { /* not canonical */ }
      }
      expect(canonical).to.deep.equal([27, 28]);
      expect(readable).to.deep.equal([0, 1, 27, 28]);
    });

    it('refuses anything that is not a recovery id in either spelling', () => {
      expect(() => ethRecoveryId(2)).to.throw(/not a recovery id/);
      expect(() => ethRecoveryId(26)).to.throw(/not a recovery id/);
      expect(() => ethRecoveryId(29)).to.throw(/not a recovery id/);
      expect(() => ethRecoveryId(35)).to.throw(/not a recovery id/);
    });
  });

  describe('isCanonicalSignature — btc', () => {
    it('accepts a canonical compressed-P2PKH signature', () => {
      expect(isCanonicalSignature(btcSig(31, ONE, ONE), 'btc')).to.equal(true);
    });

    it('accepts an uncompressed-P2PKH header', () => {
      expect(isCanonicalSignature(btcSig(27, ONE, ONE), 'btc')).to.equal(true);
    });

    it('rejects a high-S signature', () => {
      expect(isCanonicalSignature(btcSig(31, ONE, bytes32(SECP256K1_N - 1n)), 'btc')).to.equal(false);
    });

    it('rejects a segwit header', () => {
      expect(isCanonicalSignature(btcSig(39, ONE, ONE), 'btc')).to.equal(false);
      expect(isCanonicalSignature(btcSig(35, ONE, ONE), 'btc')).to.equal(false);
    });

    it('rejects the wrong length', () => {
      expect(isCanonicalSignature(Buffer.alloc(64).toString('base64'), 'btc')).to.equal(false);
      expect(isCanonicalSignature(Buffer.alloc(66).toString('base64'), 'btc')).to.equal(false);
    });

    it('rejects malformed input', () => {
      // A placeholder that is not a signature at all must not slip through on
      // the strength of a stubbed verifier downstream.
      for (const bad of ['1234356asdf', '', null, undefined, 42, {}]) {
        // @ts-expect-error a caller in plain JavaScript can pass a non-string
        expect(isCanonicalSignature(bad, 'btc'), String(bad)).to.equal(false);
      }
    });
  });

  describe('isCanonicalSignature — eth', () => {
    it('accepts the 0x spelling and refuses the bare one', () => {
      // Both decode to the same bytes, which is exactly why only one may be
      // admitted: the legacy identity hash is taken over the TEXT, so two
      // spellings are two messages. The 0x form is what clients emit.
      const sig = ethSig(ONE, ONE, 27);
      expect(isCanonicalSignature(sig, 'eth')).to.equal(true);
      expect(isCanonicalSignature(sig.slice(2), 'eth')).to.equal(false);
    });

    it('refuses uppercase hex, which decodes identically', () => {
      const sig = ethSig(ONE, ONE, 27);
      expect(isCanonicalSignature(`0x${sig.slice(2).toUpperCase()}`, 'eth')).to.equal(false);
    });

    it('rejects the bare 0/1 v spelling', () => {
      expect(isCanonicalSignature(ethSig(ONE, ONE, 0), 'eth')).to.equal(false);
      expect(isCanonicalSignature(ethSig(ONE, ONE, 1), 'eth')).to.equal(false);
    });

    it('rejects a high-S signature', () => {
      expect(isCanonicalSignature(ethSig(ONE, bytes32(SECP256K1_N - 1n), 27), 'eth')).to.equal(false);
    });

    it('rejects the wrong length and non-hex input', () => {
      expect(isCanonicalSignature(`0x${'00'.repeat(64)}`, 'eth')).to.equal(false);
      expect(isCanonicalSignature(`0x${'zz'.repeat(65)}`, 'eth')).to.equal(false);
      expect(isCanonicalSignature('', 'eth')).to.equal(false);
    });

    it('does not accept a base64 Bitcoin signature as Ethereum', () => {
      expect(isCanonicalSignature(btcSig(31, ONE, ONE), 'eth')).to.equal(false);
    });
  });

  // ── Textual canonical form ────────────────────────────────────────────
  //
  // The third re-encoding class. The bytes are identical in every case below —
  // that is the point: the legacy hash reads the text, so each spelling is a
  // separate network message carrying the owner's real signature.
  describe('textual re-spelling', () => {
    // R and S chosen so the base64 actually contains `+` and `/`: an all-zero
    // fixture encodes to a string the base64url substitution does not change,
    // and the test then passes while exercising nothing. R is below the curve
    // order, S below half of it, so the bytes are canonical and only the
    // spelling is under test.
    const B64_R = Uint8Array.from(new Array(32).fill(0xfb));
    const B64_S = Uint8Array.from(new Array(32).fill(0x7b));
    const SIG = btcSig(31, B64_R, B64_S);

    // The last data character carries 4 bits of the final byte and 2 the
    // decoder discards, so flipping a discarded bit is a second spelling of
    // the same signature.
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const lastData = SIG.length - 2;
    const flippedTail = SIG.slice(0, lastData)
      + ALPHABET[ALPHABET.indexOf(SIG.charAt(lastData)) ^ 1]
      + SIG.slice(lastData + 1);

    const respellings = {
      'padding stripped': SIG.replace(/=+$/, ''),
      'surplus padding': `${SIG}==`,
      'leading space': ` ${SIG}`,
      'trailing newline': `${SIG}\n`,
      'inner newline': `${SIG.slice(0, 20)}\n${SIG.slice(20)}`,
      'base64url alphabet': SIG.replace(/\+/g, '-').replace(/\//g, '_'),
      'signature doubled': SIG + SIG,
      // a round trip catches a spelling nobody listed
      'discarded trailing bits': flippedTail,
    };

    it('the fixture exercises what it claims to', () => {
      // without this, an all-zero signature would make two of the cases below
      // identical to the canonical spelling and they would assert nothing
      expect(SIG, 'needs + and / for the base64url case').to.match(/[+]/).and.to.match(/[/]/);
      for (const [name, variant] of Object.entries(respellings)) {
        expect(variant, `${name} must differ from the canonical spelling`).to.not.equal(SIG);
      }
    });

    it('every re-spelling decodes to the identical bytes', () => {
      const canonical = signatureBytes(SIG);
      for (const [name, variant] of Object.entries(respellings)) {
        expect(signatureBytes(variant).equals(canonical), name).to.equal(true);
      }
    });

    it('and the gate admits only the canonical one', () => {
      // the control first: without it, a gate that refused everything would
      // pass this test
      expect(isCanonicalSignature(SIG, 'btc'), 'canonical spelling').to.equal(true);
      for (const [name, variant] of Object.entries(respellings)) {
        expect(isCanonicalSignature(variant, 'btc'), name).to.equal(false);
      }
    });

    it('names the expected spelling when it refuses, so a client can be fixed', () => {
      expect(() => assertCanonicalText(` ${SIG}`, signatureBytes(SIG), 'btc'))
        .to.throw(/correctly signed but not canonically encoded/);
      expect(() => assertCanonicalText(` ${SIG}`, signatureBytes(SIG), 'btc'))
        .to.throw(SIG);
    });

    it('canonicalSignatureText is the spelling the corpus already uses', () => {
      const raw = signatureBytes(SIG);
      expect(canonicalSignatureText(raw, 'btc')).to.equal(SIG);
      expect(canonicalSignatureText(raw, 'eth')).to.equal(`0x${Buffer.from(raw).toString('hex')}`);
    });

    it('signatureBytes reads either encoding and refuses anything else', () => {
      const raw = signatureBytes(SIG);
      expect(signatureBytes(canonicalSignatureText(raw, 'eth')).equals(raw)).to.equal(true);
      expect(() => signatureBytes('not-a-signature')).to.throw(/65-byte signature/);
      expect(() => signatureBytes('')).to.throw(/non-empty/);
    });
  });


  // ── Non-canonical spellings the chain carries ─────────────────────────
  //
  // Real signatures written as literals so this runs without the corpus
  // fixture. The replay path MUST keep accepting them: a node that refuses one
  // cannot follow the chain. The ingress path refuses them, which costs nothing
  // an attacker can reach, because a re-encoded copy submitted later arrives at
  // ingress.
  describe('the non-canonical signatures already on chain', () => {
    const ON_CHAIN = [
  // h1014670
      "IMZjnU8MoU8gg6Few65DmO1U0R5ICTNVUjmHNWjjIY7NXJrMoljCXoMW0X95iToRXdZWezTFrc6S2tWeTaYbGds==",
      // h1180593
      "H2m0jNWYjjAqRn2kaZF9qAUngqg5hTAqfPxPa9CWDPFodESZk9dbYUjsaeXoGKcR6gp8GkdcGM+Zg502vh/DhRA=H2m0jNWYjjAqRn2kaZF9qAUngqg5hTAqfPxPa9CWDPFodESZk9dbYUjsaeXoGKcR6gp8GkdcGM+Zg502vh/DhRA=",
      // h1185629
      " IMHf05P8ngKXxFcM5iSg+g1Y1ytiVNiaG+Yhu1D6v5GkOLUCmldznAF/gPR9Jx3vTJOdUZuTsVvOmcRdnMxva/4=",
      // h1276088
      " H4UzSrkVsog4vbpKxhdacsNT+rCQUhZFx4q0OHEeAMQmGDX1InIO9An9I7i+B8UCFXVQlxuTPy8pxvHSiwsIolg=",
      // h1780119
      "IFenGHAt76/iTVhkOGCVmMsfknsnTYRlby2Z0lwAjYpNPQNohEShL5+BdNQXa1bR6hoJ1oU4JEcocT/YOaO8PVI==",
      // h2035645
      "INg85rV4tz7o2GjJ7n5dqFley0ZOhZzpo1mcPH5MVV3nQB7Hd78OuzI8WguFhqPAXlrs3yfQH7MCvetlYizYzGs",
    ];

    it('are refused at ingress', () => {
      for (const sig of ON_CHAIN) {
        expect(isCanonicalSignature(sig, 'btc'), sig.slice(0, 24)).to.equal(false);
      }
    });

    it('but still decode to the 65 bytes the replay path verifies', () => {
      for (const sig of ON_CHAIN) {
        expect(signatureBytes(sig).length, sig.slice(0, 24)).to.equal(65);
      }
    });

    it('and each differs from its canonical spelling only in the text', () => {
      for (const sig of ON_CHAIN) {
        const raw = signatureBytes(sig);
        // the canonical spelling of the same bytes IS admitted — so what the
        // ingress door refuses is the spelling, not the signature
        expect(isCanonicalSignature(canonicalSignatureText(raw, 'btc'), 'btc')).to.equal(true);
        expect(signatureBytes(canonicalSignatureText(raw, 'btc')).equals(raw)).to.equal(true);
      }
    });
  });

});

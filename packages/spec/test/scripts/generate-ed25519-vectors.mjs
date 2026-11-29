#!/usr/bin/env node
/**
 * Writes src/ed25519Vectors.js: the cases `assertEd25519Agrees` holds a verifier
 * to, and the suite holds `verifyEd25519` to.
 *
 * Every expected answer is declared by how the vector is built — an honest
 * signature is valid, a tampered one is not — never computed by the verifier
 * under test. Keys, messages and nonces derive from fixed labels, so the output
 * is the same on every run.
 *
 *   node test/scripts/generate-ed25519-vectors.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const L = 2n ** 252n + 27742317777372353535851937790883648493n;
/** A point of order 8: added to R, it gives R a small-order component. */
const TORSION = ed25519.Point.fromHex('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05');

const le = (bytes) => [...bytes].reduceRight((acc, b) => (acc << 8n) | BigInt(b), 0n);
const toLE32 = (n) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
const keyFor = (label) => sha256(utf8ToBytes(`flux-spec ed25519 vector key ${label}`));
const primeOrder = (publicKey) => {
  try {
    const point = ed25519.Point.fromBytes(publicKey, false);
    return !point.isSmallOrder() && point.isTorsionFree();
  } catch {
    return false;
  }
};

const vectors = [];
const add = (name, signature, message, publicKey, valid) => vectors.push({
  name,
  publicKey: bytesToHex(publicKey),
  message: bytesToHex(message),
  signature: bytesToHex(signature),
  valid,
  primeOrderKey: primeOrder(publicKey),
});

for (let i = 0; i < 4; i += 1) {
  const privateKey = keyFor(i);
  const publicKey = ed25519.getPublicKey(privateKey);
  const otherKey = ed25519.getPublicKey(keyFor(`${i}-other`));
  const message = utf8ToBytes(`FLUX_ARCANE_ATTEST_v2:vector ${i}`);
  const signature = ed25519.sign(message, privateKey);

  add(`key ${i}: honest`, signature, message, publicKey, true);
  add(`key ${i}: another message`, signature, utf8ToBytes(`FLUX_ARCANE_ATTEST_v2:vector ${i}!`), publicKey, false);
  add(`key ${i}: another key`, signature, message, otherKey, false);

  const flippedR = Uint8Array.from(signature); flippedR[3] ^= 1;
  add(`key ${i}: a bit of R flipped`, flippedR, message, publicKey, false);
  const flippedS = Uint8Array.from(signature); flippedS[40] ^= 1;
  add(`key ${i}: a bit of S flipped`, flippedS, message, publicKey, false);

  const sPlusL = Uint8Array.from(signature);
  sPlusL.set(toLE32(le(signature.subarray(32)) + L), 32);
  add(`key ${i}: S + L`, sPlusL, message, publicKey, false);

  const rTorsion = Uint8Array.from(signature);
  rTorsion.set(ed25519.Point.fromBytes(signature.subarray(0, 32)).add(TORSION).toBytes(), 0);
  add(`key ${i}: R with a small-order component, S unchanged`, rTorsion, message, publicKey, false);

  // Built with the private key: R carries a small-order component and S is
  // recomputed for it. The cofactored equation accepts it; the rule refuses it.
  const { scalar } = ed25519.utils.getExtendedPublicKey(privateKey);
  const r = le(sha512(utf8ToBytes(`flux-spec ed25519 vector nonce ${i}`))) % L;
  const R = ed25519.Point.BASE.multiply(r).add(TORSION).toBytes();
  const k = le(sha512(Uint8Array.from([...R, ...publicKey, ...message]))) % L;
  add(`key ${i}: R with a small-order component, S recomputed with the private key`,
    Uint8Array.from([...R, ...toLE32((r + k * scalar) % L)]), message, publicKey, false);
}

// R the identity, signed with the private key (S = k·a): refused in every
// encoding. The equation holds for the canonical one; the rule refuses the
// identity itself, as OpenSSL does from 3.5 on.
{
  const p = 2n ** 255n - 19n;
  const privateKey = keyFor('identity-R');
  const publicKey = ed25519.getPublicKey(privateKey);
  const { scalar } = ed25519.utils.getExtendedPublicKey(privateKey);
  const message = utf8ToBytes('FLUX_ARCANE_ATTEST_v2:identity R');
  const withSignBit = toLE32(1n); withSignBit[31] |= 0x80;
  for (const [name, R, valid] of [
    ['R the identity, canonical, S recomputed with the private key', toLE32(1n), false],
    ['R the identity encoded as y = p + 1, S recomputed with the private key', toLE32(p + 1n), false],
    ['R the identity with the sign bit of x = 0 set, S recomputed with the private key', withSignBit, false],
  ]) {
    const k = le(sha512(Uint8Array.from([...R, ...publicKey, ...message]))) % L;
    add(name, Uint8Array.from([...R, ...toLE32((k * scalar) % L)]), message, publicKey, valid);
  }
}

// The speccheck cases: a small-order or mixed-order key, or S >= L. The rule
// refuses every one.
const speccheck = JSON.parse(readFileSync(new URL('../fixtures/ed25519-speccheck.json', import.meta.url), 'utf8'));
speccheck.cases.forEach((c, i) => {
  const hex = (h) => Uint8Array.from(h.match(/../g), (b) => parseInt(b, 16));
  add(`speccheck ${i}`, hex(c.signature), hex(c.message), hex(c.pub_key), false);
});

const out = new URL('../../src/ed25519Vectors.js', import.meta.url);
writeFileSync(out, `/**
 * Ed25519 cases the network's rule answers, generated by
 * test/scripts/generate-ed25519-vectors.mjs; regenerate rather than edit. Each
 * \`valid\` is the rule's answer, declared by how the case was built.
 * \`primeOrderKey\` marks the cases a network key can meet; the rest have a key
 * the rule refuses outright. The speccheck cases are from
 * github.com/novifinancial/ed25519-speccheck.
 */
export const ED25519_VECTORS = Object.freeze(${JSON.stringify(vectors, null, 2)}.map((v) => Object.freeze(v)));
`);
console.log(`wrote ${vectors.length} vectors (${vectors.filter((v) => v.primeOrderKey).length} on a prime-order key)`);

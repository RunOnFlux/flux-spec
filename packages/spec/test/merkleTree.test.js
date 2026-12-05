import { expect } from 'chai';
import { sha256 } from '@noble/hashes/sha2.js';
import { targetsRoot, targetsProofs, verifyTargetProof } from '../src/merkleTree.js';

// RFC 9162 §2.1.3.1 as written: an entry's path, each sibling subtree hashed
// where it is needed. The reference targetsProofs must match.
/** @param {string} s */
const enc = (s) => new TextEncoder().encode(s);
/** @param {...(number[] | Uint8Array)} parts */
const cat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
/** @param {Uint8Array} e */
const leaf = (e) => sha256(cat([0x00], e));
/**
 * @param {Uint8Array} l
 * @param {Uint8Array} r
 */
const node = (l, r) => sha256(cat([0x01], l, r));
/** @param {number} n */
const split = (n) => { let k = 1; while (k * 2 < n) k *= 2; return k; };
/**
 * @param {Uint8Array[]} d
 * @returns {Uint8Array}
 */
const mth = (d) => {
  const [only] = d;
  if (d.length === 1 && only) return leaf(only);
  return node(mth(d.slice(0, split(d.length))), mth(d.slice(split(d.length))));
};
/**
 * @param {number} m
 * @param {Uint8Array[]} d
 * @returns {Uint8Array[]}
 */
function referencePath(m, d) {
  if (d.length === 1) return [];
  const k = split(d.length);
  return m < k ? [...referencePath(m, d.slice(0, k)), mth(d.slice(k))] : [...referencePath(m - k, d.slice(k)), mth(d.slice(0, k))];
}

/** @param {number} n */
const addresses = (n) => Array.from({ length: n }, (_, i) => `10.0.${i >> 8}.${i & 255}:16127`);
/** @param {Uint8Array} b */
const hex = (b) => Buffer.from(b).toString('hex');

describe('target set proofs', () => {
  // Every size to 17, and each side of every power of two to 64: each shape of
  // left-full split the tree can take.
  const SIZES = [...Array.from({ length: 17 }, (_, i) => i + 1), 31, 32, 33, 63, 64, 65, 100];

  it('match RFC 9162 paths for every shape of tree', () => {
    for (const n of SIZES) {
      const sorted = [...addresses(n)].sort();
      const entries = sorted.map(enc);
      const proofs = targetsProofs(addresses(n));
      expect(hex(targetsRoot(addresses(n))), `root, ${n}`).to.equal(hex(mth(entries)));
      sorted.forEach((address, index) => {
        const proof = proofs.get(address);
        expect(proof?.index, `${address} of ${n}`).to.equal(index);
        expect(proof?.path.map(hex), `${address} of ${n}`).to.deep.equal(referencePath(index, entries).map(hex));
      });
    }
  });

  it('verify against the root for every member, and not for another root', () => {
    for (const n of [1, 2, 3, 7, 8, 9, 33, 500]) {
      const set = addresses(n);
      const root = targetsRoot(set);
      const other = targetsRoot([...set, '10.9.9.9:16127']);
      for (const [address, proof] of targetsProofs(set)) {
        expect(verifyTargetProof(address, proof, n, root), `${address} of ${n}`).to.equal(true);
        if (n > 1) expect(verifyTargetProof(address, proof, n, other), `${address} of ${n}`).to.equal(false);
      }
    }
  });
});

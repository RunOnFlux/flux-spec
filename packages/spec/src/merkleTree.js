/**
 * A Merkle tree over a set of node addresses, and inclusion proofs into it, as
 * RFC 9162 §2.1 defines them with SHA-256: a leaf hashes `0x00 || entry`, an
 * inner node `0x01 || left || right`, so a leaf can never be read as a node.
 *
 * A team approval (session grants) signs the root of the tree over the nodes it
 * names, and each request carries its node's inclusion proof. The entries are
 * the canonical node addresses, sorted and unique, as UTF-8 bytes, so a set of
 * nodes has one root.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from './bytes.js';
import { present } from './present.js';

// consensus: merkle-leaf-prefix
const LEAF = Uint8Array.of(0x00);
// consensus: merkle-node-prefix
const NODE = Uint8Array.of(0x01);

/**
 * @param {Uint8Array} entry
 * @returns {Uint8Array}
 */
function leafHash(entry) {
  return sha256(concatBytes(LEAF, entry));
}

/**
 * @param {Uint8Array} left
 * @param {Uint8Array} right
 * @returns {Uint8Array}
 */
function nodeHash(left, right) {
  return sha256(concatBytes(NODE, left, right));
}

/**
 * @param {number} n
 * @returns {number}
 */
function largestPowerOfTwoBelow(n) {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/**
 * @param {Uint8Array[]} entries
 * @returns {Uint8Array}
 */
function treeHash(entries) {
  if (entries.length === 0) return sha256(new Uint8Array(0));
  if (entries.length === 1) return leafHash(present(entries[0], "a one-entry tree's entry"));
  const k = largestPowerOfTwoBelow(entries.length);
  return nodeHash(treeHash(entries.slice(0, k)), treeHash(entries.slice(k)));
}

/**
 * A subtree's hash and every entry's path within it, each subtree hashed once:
 * an entry's path is its path in its half, then the other half's hash.
 *
 * @param {Uint8Array[]} entries
 * @returns {{hash: Uint8Array, paths: Uint8Array[][]}}
 */
function treeWithPaths(entries) {
  if (entries.length === 1) return { hash: leafHash(present(entries[0], "a one-entry tree's entry")), paths: [[]] };
  const k = largestPowerOfTwoBelow(entries.length);
  const left = treeWithPaths(entries.slice(0, k));
  const right = treeWithPaths(entries.slice(k));
  return {
    hash: nodeHash(left.hash, right.hash),
    paths: [
      ...left.paths.map((p) => [...p, right.hash]),
      ...right.paths.map((p) => [...p, left.hash]),
    ],
  };
}

/**
 * The entries for a set of addresses: sorted, as UTF-8 bytes.
 *
 * @param {string[]} addresses - canonical node addresses
 * @returns {{sorted: string[], entries: Uint8Array[]}}
 * @throws {TypeError} on an empty set, a duplicate or a non-string
 */
function entriesFor(addresses) {
  if (!Array.isArray(addresses) || addresses.length === 0) throw new TypeError('a target set names at least one node');
  // ASCII only, so sorting by code unit is sorting by byte.
  if (addresses.some((a) => typeof a !== 'string' || !/^[\x21-\x7e]+$/.test(a))) {
    throw new TypeError('a target is a non-empty printable ASCII string');
  }
  const sorted = [...addresses].sort();
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === sorted[i - 1]) throw new TypeError(`target ${sorted[i]} is named twice`);
  }
  return { sorted, entries: sorted.map((a) => utf8ToBytes(a)) };
}

/**
 * The root of the tree over a set of addresses (RFC 9162 §2.1.1).
 *
 * @param {string[]} addresses
 * @returns {Uint8Array} 32 bytes
 */
export function targetsRoot(addresses) {
  return treeHash(entriesFor(addresses).entries);
}

/**
 * Every address's inclusion proof (RFC 9162 §2.1.3.1), with its leaf index.
 *
 * @param {string[]} addresses
 * @returns {Map<string, {index: number, path: Uint8Array[]}>}
 */
export function targetsProofs(addresses) {
  const { sorted, entries } = entriesFor(addresses);
  const { paths } = treeWithPaths(entries);
  return new Map(sorted.map((address, index) => [address, { index, path: present(paths[index], "an address's inclusion path") }]));
}

/**
 * Whether an address is in the tree with this root and size (RFC 9162 §2.1.3.2).
 *
 * @param {string} address
 * @param {{index: number, path: Uint8Array[]}} proof
 * @param {number} size - the number of addresses in the set
 * @param {Uint8Array} root
 * @returns {boolean}
 */
export function verifyTargetProof(address, proof, size, root) {
  if (typeof address !== 'string' || !proof || !Array.isArray(proof.path)) return false;
  if (!Number.isInteger(size) || size < 1 || !Number.isInteger(proof.index) || proof.index < 0) return false;
  if (!(root instanceof Uint8Array) || root.length !== 32) return false;
  if (proof.index >= size) return false;
  let fn = proof.index;
  let sn = size - 1;
  let r = leafHash(utf8ToBytes(address));
  for (const p of proof.path) {
    if (!(p instanceof Uint8Array) || p.length !== 32) return false;
    if (sn === 0) return false;
    if ((fn & 1) === 1 || fn === sn) {
      r = nodeHash(p, r);
      if ((fn & 1) === 0) {
        while ((fn & 1) === 0 && fn !== 0) {
          fn >>>= 1;
          sn >>>= 1;
        }
      }
    } else {
      r = nodeHash(r, p);
    }
    fn >>>= 1;
    sn >>>= 1;
  }
  if (sn !== 0 || r.length !== root.length) return false;
  let diff = 0;
  for (let i = 0; i < r.length; i += 1) diff |= present(r[i], 'a byte of the computed root') ^ present(root[i], 'a byte of the expected root');
  return diff === 0;
}

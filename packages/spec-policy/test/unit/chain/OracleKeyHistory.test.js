import { expect } from 'chai';
import { OracleKeyHistory } from '../../../src/chain/OracleKeyHistory.js';
import { ROLE } from '../../../src/chain/OracleKeyMessage.js';
import { SOFT_FORK_EFFECTIVE_DEPTH } from '../../../src/constants.js';

const DEPTH = SOFT_FORK_EFFECTIVE_DEPTH;

/**
 * @param {import('../../../src/chain/types.js').RoleByte} role
 * @returns {import('../../../src/chain/types.js').ParsedOracleKeyMessage}
 */
function makeMessage(role, prefix = 0x02, fill = 0xaa) {
  const pk = new Uint8Array(33).fill(fill);
  pk[0] = prefix;
  return { role, pubkey: pk, bytesConsumed: 35 };
}

describe('OracleKeyHistory', () => {
  describe('add + resolveAt', () => {
    it('returns null when empty', () => {
      const h = new OracleKeyHistory();
      expect(h.resolveAt(99999, ROLE.ORACLE)).to.equal(null);
      expect(h.resolveAt(99999, ROLE.AVAILABILITY)).to.equal(null);
    });

    it('returns null while the most recent entry is not yet effective', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      expect(h.resolveAt(1000 + DEPTH - 1, ROLE.ORACLE)).to.equal(null);
    });

    it('returns the entry once it reaches effective height', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      const result = h.resolveAt(1000 + DEPTH, ROLE.ORACLE);
      expect(result).to.not.equal(null);
      expect(result?.pubkey[0]).to.equal(0x02);
      expect(result?.pubkey[1]).to.equal(0x11);
    });

    it('returns the most recent effective pubkey across multiple messages', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      h.add(makeMessage(ROLE.ORACLE, 0x03, 0x22), 2000, 0);
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x33), 3000, 0);
      // At 2000 + DEPTH, only first two are effective; second wins.
      const result = h.resolveAt(2000 + DEPTH, ROLE.ORACLE);
      expect(result?.pubkey[0]).to.equal(0x03);
      expect(result?.pubkey[1]).to.equal(0x22);
    });

    it('rotation: old key invalid once new key becomes effective', () => {
      // Scenario: foundation rotates. Old key in force at height 1000,
      // new key published at 5000. Between 1000 + DEPTH and 5000 + DEPTH,
      // old key is authoritative. From 5000 + DEPTH onward, new key is.
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      h.add(makeMessage(ROLE.ORACLE, 0x03, 0x22), 5000, 0);

      // Just before the new key becomes effective — old still in force.
      expect(h.resolveAt(5000 + DEPTH - 1, ROLE.ORACLE)?.pubkey[1]).to.equal(0x11);

      // At effective height — new key takes over.
      expect(h.resolveAt(5000 + DEPTH, ROLE.ORACLE)?.pubkey[1]).to.equal(0x22);
    });

    it('resolves each role on its own: a newer key for one role leaves the other\'s standing', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      h.add(makeMessage(ROLE.AVAILABILITY, 0x03, 0x22), 2000, 0);
      h.add(makeMessage(ROLE.AVAILABILITY, 0x02, 0x33), 3000, 0);
      const at = 3000 + DEPTH;
      expect(h.resolveAt(at, ROLE.ORACLE)?.pubkey[1], 'the oracle key, older than two availability keys').to.equal(0x11);
      expect(h.resolveAt(at, ROLE.AVAILABILITY)?.pubkey[1], 'the newest availability key').to.equal(0x33);
    });

    it('resolves no availability key while only the oracle has one, and the reverse', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      expect(h.resolveAt(1000 + DEPTH, ROLE.AVAILABILITY)).to.equal(null);
      const g = new OracleKeyHistory();
      g.add(makeMessage(ROLE.AVAILABILITY, 0x02, 0x11), 1000, 0);
      expect(g.resolveAt(1000 + DEPTH, ROLE.ORACLE)).to.equal(null);
    });

    it('requires a role to resolve', () => {
      const h = new OracleKeyHistory();
      // @ts-expect-error a caller in plain JavaScript can omit the role
      expect(() => h.resolveAt(1000)).to.throw(TypeError, /role must be a value of ROLE/);
      expect(() => h.resolveAt(1000, 0x09)).to.throw(TypeError, /role must be a value of ROLE/);
    });

    it('rejects non-integer chainHeight', () => {
      const h = new OracleKeyHistory();
      expect(() => h.add(makeMessage(ROLE.ORACLE), 1.5, 0)).to.throw(TypeError);
    });

    it('rejects invalid ParsedOracleKeyMessage shape', () => {
      const h = new OracleKeyHistory();
      // @ts-expect-error a caller in plain JavaScript can pass any object as the message
      expect(() => h.add({ not: 'a message' }, 1000, 0)).to.throw(
        TypeError,
        /must be a ParsedOracleKeyMessage/,
      );
      // @ts-expect-error a caller in plain JavaScript can pass any object as the message
      expect(() => h.add({ pubkey: new Uint8Array(33) }, 1000, 0), 'a message with no role').to.throw(
        TypeError,
        /must be a ParsedOracleKeyMessage/,
      );
    });
  });

  describe('removeAtHeight', () => {
    it('drops entries at or above cutoff', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      h.add(makeMessage(ROLE.ORACLE, 0x03, 0x22), 2000, 0);
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x33), 3000, 0);
      const removed = h.removeAtHeight(2000);
      expect(removed).to.equal(2);
      expect(h.size).to.equal(1);
    });

    it('allows reorg replay: after remove, add, resolveAt reflects new chain', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      h.add(makeMessage(ROLE.ORACLE, 0x03, 0x22), 2000, 0);
      // Reorg: canonical chain has different key at 2000.
      h.removeAtHeight(1500);
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x44), 2000, 0);
      expect(h.resolveAt(2000 + DEPTH, ROLE.ORACLE)?.pubkey[1]).to.equal(0x44);
    });
  });

  describe('entries', () => {
    it('yields entries in chain order', () => {
      const h = new OracleKeyHistory();
      h.add(makeMessage(ROLE.ORACLE, 0x02, 0x11), 1000, 0);
      h.add(makeMessage(ROLE.AVAILABILITY, 0x03, 0x22), 2000, 0);
      const heights = [...h.entries()].map((e) => e.chainHeight);
      expect(heights).to.deep.equal([1000, 2000]);
    });
  });
});

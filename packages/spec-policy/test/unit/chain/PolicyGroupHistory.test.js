import { expect } from 'chai';
import { PolicyGroupHistory } from '../../../src/chain/PolicyGroupHistory.js';
import {
  GROUP_ACTION, GROUP_ACTION_NAME, DEFAULT_GROUP_ID, ADDR_TYPE, ADDR_TYPE_NAME,
} from '../../../src/chain/PolicyGroupMessage.js';
import { SOFT_FORK_EFFECTIVE_DEPTH } from '../../../src/constants.js';

const DEPTH = SOFT_FORK_EFFECTIVE_DEPTH; // 40

/** @typedef {import('../../../src/chain/types.js').GroupActionName} GroupActionName */
/** @typedef {import('../../../src/chain/types.js').ParsedMembershipFluxid} ParsedMembershipFluxid */

// An action name, or a raw byte for the values no name covers — the wire carries
// one byte and only two of its 256 values are defined, so a test has to be able to
// state the rest.
/** @param {GroupActionName | number} action */
function actionByteOf(action) {
  return typeof action === 'number' ? action : GROUP_ACTION[action];
}

/**
 * A definition message, as parse gives it.
 * @param {number} groupId
 * @param {number} bitmap
 * @param {GroupActionName | number} [action]
 * @returns {import('../../../src/chain/types.js').ParsedDefinition}
 */
function defMsg(groupId, bitmap, action = 'upsert') {
  const actionByte = actionByteOf(action);
  return {
    subtype: 'definition',
    groupId,
    bitmap,
    actionByte,
    action: GROUP_ACTION_NAME[actionByte] ?? null,
    bytesConsumed: 8,
  };
}

/**
 * A fluxid as a membership message carries it.
 * @param {number} addrType
 * @param {Uint8Array} bytes
 * @returns {ParsedMembershipFluxid}
 */
function fluxidOf(addrType, bytes) {
  return { addrType, addrTypeName: ADDR_TYPE_NAME[addrType] ?? null, bytes };
}

/**
 * A membership message, as parse gives it.
 * @param {number} groupId
 * @param {ParsedMembershipFluxid[]} fluxids
 * @param {GroupActionName | number} [action]
 * @returns {import('../../../src/chain/types.js').ParsedMembership}
 */
function membershipOf(groupId, fluxids, action = 'upsert') {
  const actionByte = actionByteOf(action);
  return {
    subtype: 'membership',
    groupId,
    actionByte,
    action: GROUP_ACTION_NAME[actionByte] ?? null,
    fluxids,
    bytesConsumed: 4 + fluxids.reduce((sum, { bytes }) => sum + 1 + bytes.length, 0),
  };
}

/**
 * A membership message with one bitcoin fluxid.
 * @param {number} groupId
 * @param {Uint8Array} fluxidBytes
 * @param {GroupActionName | number} [action]
 */
function memMsg(groupId, fluxidBytes, action = 'upsert') {
  return membershipOf(groupId, [fluxidOf(ADDR_TYPE.bitcoin, fluxidBytes)], action);
}

const FLUXID_A = new Uint8Array(21).fill(0xaa);
const FLUXID_B = new Uint8Array(21).fill(0xbb);
const ETH_FLUXID = new Uint8Array(20).fill(0xee);

describe('PolicyGroupHistory', () => {
  // The action byte has 256 values and two of them are defined. A definition
  // carrying any other value grants nothing, as the membership half does.
  describe('an action byte nobody defined grants nothing', () => {
    const UNDEFINED = [0x00, 0x03, 0x07, 0xff];

    it('grants nothing, for any group including the default one', () => {
      for (const byte of UNDEFINED) {
        for (const groupId of [DEFAULT_GROUP_ID, 5]) {
          const h = new PolicyGroupHistory();
          h.add(defMsg(groupId, 0xff00, byte), 100, 0);
          expect(
            h.resolveGroupBitmap(groupId, 100 + DEPTH),
            `group ${groupId}, byte 0x${byte.toString(16)}`,
          ).to.equal(0);
        }
      }
    });

    it('masks a grant in force rather than leaving it standing', () => {
      // The message we cannot read is the group's most recent word, so it decides,
      // and what it decides is nothing. A message no reader understands must not be
      // what keeps a privilege alive.
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0xff00, 'upsert'), 100, 0);
      h.add(defMsg(1, 0xff00, 0x07), 200, 0);
      expect(h.resolveGroupBitmap(1, 100 + DEPTH), 'before it takes effect').to.equal(0xff00);
      expect(h.resolveGroupBitmap(1, 200 + DEPTH), 'once effective').to.equal(0);
    });

    it('answers it the same way the membership half does', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0xff00, 0x07), 100, 0);
      h.add(memMsg(1, FLUXID_A, 0x07), 100, 1);
      expect(h.resolveGroupBitmap(1, 100 + DEPTH), 'definition').to.equal(0);
      expect(h.resolveFluxidGroups(FLUXID_A, 100 + DEPTH).has(1), 'membership').to.equal(false);
    });

    it('leaves the two defined bytes doing what they always did', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0xff00, 'upsert'), 100, 0);
      expect(h.resolveGroupBitmap(1, 100 + DEPTH)).to.equal(0xff00);
      h.add(defMsg(1, 0, 'delete'), 200, 0);
      expect(h.resolveGroupBitmap(1, 200 + DEPTH)).to.equal(0);
    });
  });

  describe('group definitions', () => {
    it('returns 0 for undefined groups', () => {
      const h = new PolicyGroupHistory();
      expect(h.resolveGroupBitmap(1, 100)).to.equal(0);
    });

    it('returns 0 before effective height', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0xff00), 100, 0);
      expect(h.resolveGroupBitmap(1, 100 + DEPTH - 1)).to.equal(0);
      expect(h.resolveGroupBitmap(1, 100 + DEPTH)).to.equal(0xff00);
    });

    it('resolves most recent effective definition', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0x0100), 100, 0);
      h.add(defMsg(1, 0x0300), 200, 0);

      // At height 140: first is effective, second not yet
      expect(h.resolveGroupBitmap(1, 100 + DEPTH)).to.equal(0x0100);
      // At height 240: both effective, most recent wins
      expect(h.resolveGroupBitmap(1, 200 + DEPTH)).to.equal(0x0300);
    });

    it('returns 0 after group deletion', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0x0100), 100, 0);
      h.add(defMsg(1, 0, 'delete'), 200, 0);

      expect(h.resolveGroupBitmap(1, 100 + DEPTH)).to.equal(0x0100);
      expect(h.resolveGroupBitmap(1, 200 + DEPTH)).to.equal(0);
    });
  });

  describe('memberships', () => {
    it('always includes default group', () => {
      const h = new PolicyGroupHistory();
      const groups = h.resolveFluxidGroups(FLUXID_A, 100);
      expect(groups.has(DEFAULT_GROUP_ID)).to.be.true;
      expect(groups.size).to.equal(1);
    });

    it('adds fluxid to a group after effective height', () => {
      const h = new PolicyGroupHistory();
      h.add(memMsg(1, FLUXID_A), 100, 0);

      const before = h.resolveFluxidGroups(FLUXID_A, 100 + DEPTH - 1);
      expect(before.has(1)).to.be.false;

      const after = h.resolveFluxidGroups(FLUXID_A, 100 + DEPTH);
      expect(after.has(1)).to.be.true;
      expect(after.has(DEFAULT_GROUP_ID)).to.be.true;
    });

    it('removes fluxid from a group', () => {
      const h = new PolicyGroupHistory();
      h.add(memMsg(1, FLUXID_A, 'upsert'), 100, 0);
      h.add(memMsg(1, FLUXID_A, 'delete'), 200, 0);

      expect(h.resolveFluxidGroups(FLUXID_A, 100 + DEPTH).has(1)).to.be.true;
      expect(h.resolveFluxidGroups(FLUXID_A, 200 + DEPTH).has(1)).to.be.false;
    });

    it('tracks multiple groups per fluxid', () => {
      const h = new PolicyGroupHistory();
      h.add(memMsg(1, FLUXID_A), 100, 0);
      h.add(memMsg(2, FLUXID_A), 100, 0);

      const groups = h.resolveFluxidGroups(FLUXID_A, 100 + DEPTH);
      expect(groups.has(0)).to.be.true;
      expect(groups.has(1)).to.be.true;
      expect(groups.has(2)).to.be.true;
    });

    it('isolates fluxids from each other', () => {
      const h = new PolicyGroupHistory();
      h.add(memMsg(1, FLUXID_A), 100, 0);

      expect(h.resolveFluxidGroups(FLUXID_A, 100 + DEPTH).has(1)).to.be.true;
      expect(h.resolveFluxidGroups(FLUXID_B, 100 + DEPTH).has(1)).to.be.false;
    });

    it('handles batch membership messages', () => {
      const h = new PolicyGroupHistory();
      h.add(membershipOf(1, [
        fluxidOf(ADDR_TYPE.bitcoin, FLUXID_A),
        fluxidOf(ADDR_TYPE.bitcoin, FLUXID_B),
      ], GROUP_ACTION.upsert), 100, 0);

      const height = 100 + DEPTH;
      expect(h.resolveFluxidGroups(FLUXID_A, height).has(1)).to.be.true;
      expect(h.resolveFluxidGroups(FLUXID_B, height).has(1)).to.be.true;
    });

    it('handles Ethereum fluxids', () => {
      const h = new PolicyGroupHistory();
      h.add(membershipOf(1, [fluxidOf(ADDR_TYPE.ethereum, ETH_FLUXID)], GROUP_ACTION.upsert), 100, 0);

      expect(h.resolveFluxidGroups(ETH_FLUXID, 100 + DEPTH).has(1)).to.be.true;
    });
  });

  describe('reorg rollback', () => {
    it('removes definitions at or above the given height', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 0x0100), 100, 0);
      h.add(defMsg(1, 0x0300), 200, 0);

      const removed = h.removeAtHeight(200);
      expect(removed).to.equal(1);
      expect(h.resolveGroupBitmap(1, 200 + DEPTH)).to.equal(0x0100);
    });

    it('removes memberships at or above the given height', () => {
      const h = new PolicyGroupHistory();
      h.add(memMsg(1, FLUXID_A), 100, 0);
      h.add(memMsg(2, FLUXID_A), 200, 0);

      h.removeAtHeight(200);
      const groups = h.resolveFluxidGroups(FLUXID_A, 200 + DEPTH);
      expect(groups.has(1)).to.be.true;
      expect(groups.has(2)).to.be.false;
    });

    it('garbage-collects empty entries', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(5, 0x0100), 100, 0);
      h.removeAtHeight(100);
      expect(h.groupCount).to.equal(0);
    });
  });

  describe('end-to-end resolution', () => {
    it('unions bitmaps from multiple groups', () => {
      const h = new PolicyGroupHistory();
      // Group 0 (default): grants feature bit 17 (networkSharing)
      h.add(defMsg(0, 1 << 17), 100, 0);
      // Group 1 (enterprise): grants feature bit 19 (telemetry)
      h.add(defMsg(1, 1 << 19), 100, 0);
      // Assign fluxid to group 1
      h.add(memMsg(1, FLUXID_A), 100, 0);

      const height = 100 + DEPTH;
      const groups = h.resolveFluxidGroups(FLUXID_A, height);
      expect(groups.has(0)).to.be.true;
      expect(groups.has(1)).to.be.true;

      let bitmap = 0;
      for (const gid of groups) {
        bitmap |= h.resolveGroupBitmap(gid, height);
      }
      // Should have both bits set
      expect((bitmap >>> 17) & 1).to.equal(1);
      expect((bitmap >>> 19) & 1).to.equal(1);
    });
  });

  describe('metrics', () => {
    it('tracks counts correctly', () => {
      const h = new PolicyGroupHistory();
      expect(h.definitionCount).to.equal(0);
      expect(h.membershipCount).to.equal(0);
      expect(h.groupCount).to.equal(0);
      expect(h.fluxidCount).to.equal(0);

      h.add(defMsg(1, 0x0100), 100, 0);
      h.add(memMsg(1, FLUXID_A), 100, 0);

      expect(h.definitionCount).to.equal(1);
      expect(h.membershipCount).to.equal(1);
      expect(h.groupCount).to.equal(1);
      expect(h.fluxidCount).to.equal(1);
    });
  });
});

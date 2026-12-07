import { expect } from 'chai';
import { Assignment } from '../../src/placement/Assignment.js';

// Assignment — the sealed name->node map for pinned placement. It owns the
// replica model (namedEntries / replicaNames / replicaCount / replicasFor),
// plus the cleartext projections (identitySet, instanceCount) that the derive
// step reads.

const OUTPOINT = 'a'.repeat(64) + ':0';

function assignment(overrides = {}) {
  return new Assignment({ targetIps: {}, targetOutpoints: {}, ...overrides });
}

describe('Assignment', () => {
  describe('construction', () => {
    it('creates from plain object', () => {
      const a = assignment({ targetIps: { '1.2.3.4': ['s1'] } });
      expect(a.targetIps).to.deep.equal({ '1.2.3.4': ['s1'] });
      expect(a.targetOutpoints).to.deep.equal({});
    });

    it('none() is empty', () => {
      const a = Assignment.none();
      expect(a.targetIps).to.deep.equal({});
      expect(a.targetOutpoints).to.deep.equal({});
      expect(a.hasAssignments()).to.be.false;
    });

    it('from() handles undefined/null input', () => {
      expect(Assignment.from(null).hasAssignments()).to.be.false;
      expect(Assignment.from(undefined).hasAssignments()).to.be.false;
    });

    it('from() fills missing maps with defaults', () => {
      const a = Assignment.from({ targetIps: { '1.2.3.4': ['s1'] } });
      expect(a.targetIps).to.deep.equal({ '1.2.3.4': ['s1'] });
      expect(a.targetOutpoints).to.deep.equal({});
    });
  });

  describe('hasAssignments', () => {
    it('false when both maps empty', () => {
      expect(Assignment.none().hasAssignments()).to.be.false;
    });

    it('true when targetIps populated', () => {
      expect(assignment({ targetIps: { '1.2.3.4': ['s1'] } }).hasAssignments()).to.be.true;
    });

    it('true when targetOutpoints populated', () => {
      expect(assignment({ targetOutpoints: { [OUTPOINT]: ['s1'] } }).hasAssignments()).to.be.true;
    });
  });

  describe('namedEntries / replicaNames / replicaCount', () => {
    it('empty for an empty assignment', () => {
      const a = Assignment.none();
      expect(a.namedEntries()).to.deep.equal([]);
      expect(a.replicaNames()).to.deep.equal([]);
      expect(a.replicaCount()).to.equal(0);
    });

    it('walks both maps in field order with node keys', () => {
      const a = assignment({
        targetIps: { '1.2.3.4': ['s1', 's2'] },
        targetOutpoints: { [OUTPOINT]: ['s3'] },
      });
      expect(a.namedEntries()).to.deep.equal([
        { target: 'targetIps', nodeKey: '1.2.3.4', names: ['s1', 's2'] },
        { target: 'targetOutpoints', nodeKey: OUTPOINT, names: ['s3'] },
      ]);
      expect(a.replicaNames()).to.deep.equal(['s1', 's2', 's3']);
      expect(a.replicaCount()).to.equal(3);
    });
  });

  describe('replicasFor', () => {
    const a = assignment({
      targetIps: { '1.2.3.4': ['s1', 's2'], '5.6.7.8': ['s4'] },
      targetOutpoints: { [OUTPOINT]: ['s3'] },
    });

    it('returns the names pinned to my IP', () => {
      expect(a.replicasFor({ ip: '1.2.3.4' })).to.deep.equal(['s1', 's2']);
    });

    it('returns the names pinned to my outpoint', () => {
      expect(a.replicasFor({ outpoint: OUTPOINT })).to.deep.equal(['s3']);
    });

    it('unions entries when one node matches through both forms', () => {
      expect(a.replicasFor({ ip: '1.2.3.4', outpoint: OUTPOINT })).to.deep.equal(['s1', 's2', 's3']);
    });

    it('returns empty for an unmatched node', () => {
      expect(a.replicasFor({ ip: '9.9.9.9' })).to.deep.equal([]);
      expect(a.replicasFor({})).to.deep.equal([]);
    });

    it('matches an IP key as a node address: a bare IP is that IP at the default API port', () => {
      const q = assignment({ targetIps: { '1.2.3.4': ['s7'], '5.6.7.8:16197': ['s8'] } });
      expect(q.replicasFor({ ip: '1.2.3.4:16127' })).to.deep.equal(['s7']);
      expect(q.replicasFor({ ip: '1.2.3.4:16197' }), 'another port is another node').to.deep.equal([]);
      expect(q.replicasFor({ ip: '5.6.7.8:16197' })).to.deep.equal(['s8']);
      expect(q.replicasFor({ ip: '5.6.7.8' }), 'the bare IP is the default port').to.deep.equal([]);
    });
  });

  describe('identitySet', () => {
    it('is empty for an empty assignment', () => {
      expect(Assignment.none().identitySet()).to.deep.equal({
        targetIps: [], targetOutpoints: [], targetOperators: [],
      });
    });

    it('projects the sorted node keys, names stripped, operators always empty', () => {
      const a = assignment({
        targetIps: { '5.6.7.8': ['s4'], '1.2.3.4': ['s1', 's2'] },
        targetOutpoints: { [OUTPOINT]: ['s3'] },
      });
      expect(a.identitySet()).to.deep.equal({
        targetIps: ['1.2.3.4', '5.6.7.8'],
        targetOutpoints: [OUTPOINT],
        targetOperators: [],
      });
    });
  });

  describe('instanceCount', () => {
    it('is 0 for an empty assignment', () => {
      expect(Assignment.none().instanceCount()).to.equal(0);
    });

    it('is the total replica count', () => {
      const a = assignment({
        targetIps: { '1.2.3.4': ['s1', 's2'], '5.6.7.8': ['s4'] },
        targetOutpoints: { [OUTPOINT]: ['s3'] },
      });
      expect(a.instanceCount()).to.equal(4);
    });
  });

  describe('toCanonical', () => {
    it('carries both maps verbatim', () => {
      const a = assignment({ targetIps: { '1.2.3.4': ['s1', 's2'] } });
      expect(a.toCanonical()).to.deep.equal({
        targetIps: { '1.2.3.4': ['s1', 's2'] },
        targetOutpoints: {},
      });
    });
  });

  describe('serialize', () => {
    it('omits maps at their (empty) default', () => {
      expect(Assignment.none().serialize()).to.deep.equal({});
    });

    it('includes only non-empty maps', () => {
      const a = assignment({ targetOutpoints: { [OUTPOINT]: ['s1'] } });
      const s = a.serialize();
      expect(s).to.not.have.property('targetIps');
      expect(s.targetOutpoints).to.deep.equal({ [OUTPOINT]: ['s1'] });
    });

    it("is the caller's own copy: changing it changes neither the assignment nor its next form", () => {
      const a = assignment({ targetIps: { '1.2.3.4': ['s1'] } });
      const s = a.serialize();
      s.targetIps?.['1.2.3.4']?.push('s2');
      expect(a.serialize().targetIps).to.deep.equal({ '1.2.3.4': ['s1'] });
    });
  });

  describe('withDefaults', () => {
    it('fills both maps from null', () => {
      expect(Assignment.withDefaults(null)).to.deep.equal({ targetIps: {}, targetOutpoints: {} });
    });

    it('fills missing maps on partial object, preserving existing', () => {
      const blob = Assignment.withDefaults({ targetIps: { '1.2.3.4': ['s1'] } });
      expect(blob.targetIps).to.deep.equal({ '1.2.3.4': ['s1'] });
      expect(blob.targetOutpoints).to.deep.equal({});
    });
  });

  describe('isDefault', () => {
    it('true for an empty assignment', () => {
      expect(Assignment.none().isDefault()).to.be.true;
    });

    it('false when any map is populated', () => {
      expect(assignment({ targetIps: { '1.2.3.4': ['s1'] } }).isDefault()).to.be.false;
    });
  });

  describe('equals', () => {
    it('equal when same maps', () => {
      const a = assignment({ targetIps: { '1.2.3.4': ['s1'] } });
      const b = assignment({ targetIps: { '1.2.3.4': ['s1'] } });
      expect(a.equals(b)).to.be.true;
    });

    it('equal for two empty assignments', () => {
      expect(Assignment.none().equals(Assignment.from(null))).to.be.true;
    });

    it('not equal when targetIps differ', () => {
      const a = assignment({ targetIps: { '1.2.3.4': ['s1'] } });
      const b = assignment({ targetIps: { '1.2.3.4': ['s2'] } });
      expect(a.equals(b)).to.be.false;
    });

    it('not equal when targetOutpoints differ', () => {
      const a = assignment({ targetOutpoints: { [OUTPOINT]: ['s1'] } });
      expect(a.equals(Assignment.none())).to.be.false;
    });

    it('rejects non-Assignment', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(Assignment.none().equals({})).to.be.false;
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(Assignment.none().equals(null)).to.be.false;
    });
  });
});

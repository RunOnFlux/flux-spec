import { expect } from 'chai';
import { Placement } from '../../src/placement/Placement.js';

// Placement is cleartext-only: the three targeting fields are arrays of
// typed node identity (names stripped), and a stored `mode` carries
// pinned-vs-candidate. The name->node map and the replica model live on
// Assignment (see Assignment.test.js). `mode` here is the materialized value
// passed at construction — its derivation from the assignment is covered by the
// FluxAppSpecV9 replica tests.

const noTargets = { targetIps: [], targetOutpoints: [], targetOperators: [] };

function placement(overrides = {}) {
  return new Placement({
    staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null, mode: 'none', ...noTargets, ...overrides,
  });
}

describe('Placement', () => {
  describe('construction', () => {
    it('creates from plain object', () => {
      const p = placement({ staticIp: true });
      expect(p.staticIp).to.equal(true);
      expect(p.dataCenter).to.equal(false);
      expect(p.geoAllow).to.be.null;
      expect(p.geoDeny).to.be.null;
      expect(p.targetIps).to.deep.equal([]);
      expect(p.targetOutpoints).to.deep.equal([]);
      expect(p.targetOperators).to.deep.equal([]);
    });

    it('none() returns no constraints', () => {
      const p = Placement.none();
      expect(p.staticIp).to.equal(false);
      expect(p.dataCenter).to.equal(false);
      expect(p.geoAllow).to.be.null;
      expect(p.geoDeny).to.be.null;
      expect(p.targetIps).to.deep.equal([]);
      expect(p.targetOutpoints).to.deep.equal([]);
      expect(p.targetOperators).to.deep.equal([]);
      expect(p.mode()).to.equal('none');
    });

    it('from() handles undefined/null input', () => {
      expect(Placement.from(null).staticIp).to.equal(false);
      expect(Placement.from(undefined).staticIp).to.equal(false);
    });

    it('from() fills missing fields with defaults', () => {
      const p = Placement.from({ staticIp: true });
      expect(p.staticIp).to.equal(true);
      expect(p.dataCenter).to.equal(false);
      expect(p.geoAllow).to.be.null;
      expect(p.geoDeny).to.be.null;
      expect(p.targetIps).to.deep.equal([]);
      expect(p.targetOutpoints).to.deep.equal([]);
      expect(p.targetOperators).to.deep.equal([]);
      expect(p.mode()).to.equal('none');
    });

    // The predicates read `.length` and `.includes`, so a map in a targeting
    // field does not throw — it makes hasTargets() false and matchesTarget()
    // true for every node, which is a pin list that restricts nothing, so the
    // constructor refuses it.
    it('refuses a targeting field that is not an array, naming the assignment shape', () => {
      for (const field of ['targetIps', 'targetOutpoints', 'targetOperators']) {
        for (const wrong of [{}, { '1.2.3.4': null }, null, 'a.b.c.d']) {
          expect(() => placement({ [field]: wrong }), `${field} = ${JSON.stringify(wrong)}`)
            .to.throw(TypeError, new RegExp(`${field} must be an array.*assignment shape`));
        }
      }
      // @ts-expect-error a caller in plain JavaScript can pass targets in the assignment shape
      expect(() => Placement.from({ targetIps: { '1.2.3.4': null } }), 'from() is the same door')
        .to.throw(TypeError, /targetIps must be an array/);
    });

    it('refuses a targeting field left out, rather than failing on first use', () => {
      const base = { staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null, targetIps: [], targetOutpoints: [], targetOperators: [], mode: /** @type {const} */ ('none') };
      for (const field of /** @type {const} */ (['targetIps', 'targetOutpoints', 'targetOperators'])) {
        const { [field]: _left, ...without } = base;
        expect(() => new Placement(/** @type {any} */ (without)), field).to.throw(TypeError, new RegExp(`${field} must be an array`));
      }
    });
  });

  describe('mode', () => {
    it("defaults to 'none'", () => {
      expect(Placement.none().mode()).to.equal('none');
    });

    it('returns the stored materialized mode', () => {
      expect(placement({ targetIps: ['1.2.3.4'], mode: 'candidate' }).mode()).to.equal('candidate');
      expect(placement({ targetIps: ['1.2.3.4'], mode: 'pinned' }).mode()).to.equal('pinned');
    });
  });

  describe('toCanonical', () => {
    it('returns plain object with all fields including mode', () => {
      const p = placement({ staticIp: true, dataCenter: true });
      expect(p.toCanonical()).to.deep.equal({
        staticIp: true, dataCenter: true, geoAllow: null, geoDeny: null,
        targetIps: [], targetOutpoints: [], targetOperators: [], mode: 'none',
      });
    });

    it('includes geoAllow when set', () => {
      const allow = [{ continent: 'EU' }];
      const p = placement({ geoAllow: allow });
      expect(p.toCanonical().geoAllow).to.deep.equal(allow);
      expect(p.toCanonical().geoDeny).to.be.null;
    });

    it('includes geoDeny when set', () => {
      const deny = [{ continent: 'AS' }];
      const p = placement({ geoDeny: deny });
      expect(p.toCanonical().geoAllow).to.be.null;
      expect(p.toCanonical().geoDeny).to.deep.equal(deny);
    });

    it('includes target arrays and mode when set', () => {
      const p = placement({ targetIps: ['1.2.3.4'], targetOperators: ['pubkey1'], mode: 'candidate' });
      const c = p.toCanonical();
      expect(c.targetIps).to.deep.equal(['1.2.3.4']);
      expect(c.targetOutpoints).to.deep.equal([]);
      expect(c.targetOperators).to.deep.equal(['pubkey1']);
      expect(c.mode).to.equal('candidate');
    });

    it('carries the identity set for a pinned placement (names stripped)', () => {
      const p = placement({ targetIps: ['1.2.3.4', '5.6.7.8'], mode: 'pinned' });
      expect(p.toCanonical().targetIps).to.deep.equal(['1.2.3.4', '5.6.7.8']);
      expect(p.toCanonical().mode).to.equal('pinned');
    });
  });

  describe('serialize', () => {
    it('omits fields at their defaults', () => {
      const p = Placement.none();
      expect(p.serialize()).to.deep.equal({});
    });

    it('includes only non-default fields', () => {
      const p = placement({ staticIp: true, targetIps: ['1.2.3.4'], mode: 'candidate' });
      const s = p.serialize();
      expect(s.staticIp).to.equal(true);
      expect(s.targetIps).to.deep.equal(['1.2.3.4']);
      expect(s.mode).to.equal('candidate');
      expect(s).to.not.have.property('dataCenter');
      expect(s).to.not.have.property('targetOutpoints');
      expect(s).to.not.have.property('targetOperators');
    });

    it("omits mode when it is the default 'none'", () => {
      expect(Placement.none().serialize()).to.not.have.property('mode');
    });

    it("is the caller's own copy: changing it changes neither the placement nor its next form", () => {
      const allow = [{ continent: 'EU', country: 'DE' }];
      const p = placement({ geoAllow: allow, targetIps: ['1.2.3.4'], mode: 'candidate' });
      const s = p.serialize();
      s.targetIps?.push('5.6.7.8');
      s.geoAllow?.push({ continent: 'NA' });
      expect(p.serialize().targetIps).to.deep.equal(['1.2.3.4']);
      expect(p.serialize().geoAllow).to.deep.equal(allow);
    });
  });

  describe('equals', () => {
    it('equal when same values', () => {
      const a = placement();
      const b = Placement.none();
      expect(a.equals(b)).to.be.true;
    });

    it('not equal when staticIp differs', () => {
      const a = placement({ staticIp: true });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when dataCenter differs', () => {
      const a = placement({ dataCenter: true });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when geoAllow differs', () => {
      const a = placement({ geoAllow: [{ continent: 'EU' }] });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when geoDeny differs', () => {
      const a = placement({ geoDeny: [{ continent: 'AS' }] });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when targetIps differs', () => {
      const a = placement({ targetIps: ['1.2.3.4'], mode: 'candidate' });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when targetOutpoints differs', () => {
      const a = placement({ targetOutpoints: ['a'.repeat(64) + ':0'], mode: 'candidate' });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when targetOperators differs', () => {
      const a = placement({ targetOperators: ['pubkey1'], mode: 'candidate' });
      expect(a.equals(Placement.none())).to.be.false;
    });

    it('not equal when only mode differs (same identity set, candidate vs pinned)', () => {
      const a = placement({ targetIps: ['1.2.3.4'], mode: 'candidate' });
      const b = placement({ targetIps: ['1.2.3.4'], mode: 'pinned' });
      expect(a.equals(b)).to.be.false;
    });

    it('rejects non-Placement', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(Placement.none().equals({})).to.be.false;
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(Placement.none().equals(null)).to.be.false;
    });
  });

  describe('geo predicates', () => {
    it('hasGeoRestrictions returns false when no geo constraints', () => {
      expect(Placement.none().hasGeoRestrictions()).to.be.false;
    });

    it('hasGeoRestrictions returns true when geoAllow set', () => {
      const p = placement({ geoAllow: [{ continent: 'EU' }] });
      expect(p.hasGeoRestrictions()).to.be.true;
    });

    it('hasGeoRestrictions returns true when geoDeny set', () => {
      const p = placement({ geoDeny: [{ continent: 'AS' }] });
      expect(p.hasGeoRestrictions()).to.be.true;
    });

    it('hasGeoAllow returns false when null', () => {
      expect(Placement.none().hasGeoAllow()).to.be.false;
    });

    it('hasGeoAllow returns true when populated', () => {
      const p = placement({ geoAllow: [{ continent: 'EU' }] });
      expect(p.hasGeoAllow()).to.be.true;
    });

    // An empty allow list is the list nothing satisfies, and the conversion of
    // contradicting legacy pins produces one. The three below have to agree:
    // a predicate reporting "no allow list" for the most restrictive list there
    // is would read as no restriction at all.
    it('hasGeoAllow returns true for an empty list, which restricts hardest', () => {
      const p = placement({ geoAllow: [] });
      expect(p.hasGeoAllow()).to.be.true;
    });

    it('isAllowedIn refuses every location for an empty allow list', () => {
      const p = placement({ geoAllow: [] });
      expect(p.isAllowedIn({ continent: 'EU', country: 'DE' })).to.be.false;
      expect(p.isAllowedIn({ continent: 'NA', country: 'US' })).to.be.false;
      // the control: a populated list still admits what it names, so the two
      // falses above are the empty list and not isAllowedIn refusing outright
      expect(placement({ geoAllow: [{ continent: 'EU' }] })
        .isAllowedIn({ continent: 'EU', country: 'DE' })).to.be.true;
    });

    it('matches refuses every node for an empty allow list', () => {
      const p = placement({ geoAllow: [] });
      const node = { hasStaticIp: true, isDataCenter: true, location: { continent: 'EU', country: 'DE' } };
      expect(p.matches(node)).to.be.false;
      expect(placement({ geoAllow: [{ continent: 'EU' }] }).matches(node)).to.be.true;
    });

    it('hasGeoDeny returns false when null', () => {
      expect(Placement.none().hasGeoDeny()).to.be.false;
    });

    it('hasGeoDeny returns true when populated', () => {
      const p = placement({ geoDeny: [{ continent: 'AS' }] });
      expect(p.hasGeoDeny()).to.be.true;
    });
  });

  describe('isAllowedIn / isDeniedIn', () => {
    it('isAllowedIn returns true when no allow list', () => {
      expect(Placement.none().isAllowedIn({ continent: 'EU' })).to.be.true;
    });

    it('isAllowedIn returns true for matching continent', () => {
      const p = placement({ geoAllow: [{ continent: 'EU' }] });
      expect(p.isAllowedIn({ continent: 'EU', country: 'DE' })).to.be.true;
    });

    it('isAllowedIn returns false for non-matching continent', () => {
      const p = placement({ geoAllow: [{ continent: 'EU' }] });
      expect(p.isAllowedIn({ continent: 'NA' })).to.be.false;
    });

    it('isAllowedIn checks country when specified', () => {
      const p = placement({ geoAllow: [{ continent: 'EU', country: 'DE' }] });
      expect(p.isAllowedIn({ continent: 'EU', country: 'DE' })).to.be.true;
      expect(p.isAllowedIn({ continent: 'EU', country: 'FR' })).to.be.false;
    });

    it('isDeniedIn returns false when no deny list', () => {
      expect(Placement.none().isDeniedIn({ continent: 'AS' })).to.be.false;
    });

    it('isDeniedIn returns true for matching continent', () => {
      const p = placement({ geoDeny: [{ continent: 'AS' }] });
      expect(p.isDeniedIn({ continent: 'AS', country: 'CN' })).to.be.true;
    });

    it('isDeniedIn returns false for non-matching continent', () => {
      const p = placement({ geoDeny: [{ continent: 'AS' }] });
      expect(p.isDeniedIn({ continent: 'EU' })).to.be.false;
    });

    it('isDeniedIn checks country when specified', () => {
      const p = placement({ geoDeny: [{ continent: 'AS', country: 'CN' }] });
      expect(p.isDeniedIn({ continent: 'AS', country: 'CN' })).to.be.true;
      expect(p.isDeniedIn({ continent: 'AS', country: 'JP' })).to.be.false;
    });

    describe('region matching is proof-based in both directions', () => {
      // Region data comes from the iplocation table and is absent for some
      // nodes. A region pin is a promise: an allow matches only a node whose
      // region is known to equal it - an unknown region would deliver "the
      // country, probably" against a spec that bought the region. A deny
      // likewise applies only on proof - a ban must not widen beyond what it
      // can prove.
      it('an allow with a region does not match a node whose region is unknown', () => {
        const p = placement({ geoAllow: [{ continent: 'NA', country: 'US', region: 'US-CA' }] });
        expect(p.isAllowedIn({ continent: 'NA', country: 'US' })).to.be.false;
      });

      it('an allow with a region rejects a node in a different known region', () => {
        const p = placement({ geoAllow: [{ continent: 'NA', country: 'US', region: 'US-CA' }] });
        expect(p.isAllowedIn({ continent: 'NA', country: 'US', region: 'US-TX' })).to.be.false;
        expect(p.isAllowedIn({ continent: 'NA', country: 'US', region: 'US-CA' })).to.be.true;
      });

      it('a deny with a region only applies when the node region is known to equal it', () => {
        const p = placement({ geoDeny: [{ continent: 'NA', country: 'US', region: 'US-HI' }] });
        expect(p.isDeniedIn({ continent: 'NA', country: 'US', region: 'US-HI' })).to.be.true;
        expect(p.isDeniedIn({ continent: 'NA', country: 'US', region: 'US-CA' })).to.be.false;
        expect(p.isDeniedIn({ continent: 'NA', country: 'US' })).to.be.false;
      });

      it('matches applies proof-based region matching end to end', () => {
        const denyRegion = placement({ geoDeny: [{ continent: 'NA', country: 'US', region: 'US-HI' }] });
        expect(denyRegion.matches({ hasStaticIp: false, isDataCenter: false, location: { continent: 'NA', country: 'US' } })).to.be.true;
        expect(denyRegion.matches({ hasStaticIp: false, isDataCenter: false, location: { continent: 'NA', country: 'US', region: 'US-HI' } })).to.be.false;
        const allowRegion = placement({ geoAllow: [{ continent: 'NA', country: 'US', region: 'US-CA' }] });
        expect(allowRegion.matches({ hasStaticIp: false, isDataCenter: false, location: { continent: 'NA', country: 'US' } })).to.be.false;
        expect(allowRegion.matches({ hasStaticIp: false, isDataCenter: false, location: { continent: 'NA', country: 'US', region: 'US-CA' } })).to.be.true;
        expect(allowRegion.matches({ hasStaticIp: false, isDataCenter: false, location: { continent: 'NA', country: 'US', region: 'US-TX' } })).to.be.false;
      });
    });
  });

  describe('target predicates', () => {
    it('hasTargets returns false when all empty', () => {
      expect(Placement.none().hasTargets()).to.be.false;
    });

    it('hasTargets returns true when targetIps populated', () => {
      expect(placement({ targetIps: ['1.2.3.4'], mode: 'candidate' }).hasTargets()).to.be.true;
    });

    it('hasTargets returns true when targetOutpoints populated', () => {
      expect(placement({ targetOutpoints: ['a'.repeat(64) + ':0'], mode: 'candidate' }).hasTargets()).to.be.true;
    });

    it('hasTargets returns true when targetOperators populated', () => {
      expect(placement({ targetOperators: ['pubkey1'], mode: 'candidate' }).hasTargets()).to.be.true;
    });
  });

  describe('matchesTarget', () => {
    it('returns true when no targets set (run anywhere)', () => {
      expect(Placement.none().matchesTarget({ ip: '1.2.3.4' })).to.be.true;
    });

    it('matches by IP', () => {
      const p = placement({ targetIps: ['1.2.3.4', '5.6.7.8'], mode: 'candidate' });
      expect(p.matchesTarget({ ip: '1.2.3.4' })).to.be.true;
      expect(p.matchesTarget({ ip: '9.9.9.9' })).to.be.false;
    });

    it('matches by outpoint', () => {
      const p = placement({ targetOutpoints: ['abc123:0', 'def456:1'], mode: 'candidate' });
      expect(p.matchesTarget({ outpoint: 'abc123:0' })).to.be.true;
      expect(p.matchesTarget({ outpoint: 'xyz:0' })).to.be.false;
    });

    it('matches by operator', () => {
      const p = placement({ targetOperators: ['pubkey1', 'pubkey2'], mode: 'candidate' });
      expect(p.matchesTarget({ operator: 'pubkey1' })).to.be.true;
      expect(p.matchesTarget({ operator: 'unknown' })).to.be.false;
    });

    it('is mode-agnostic — a pinned identity targets the node like a candidate one', () => {
      const p = placement({ targetIps: ['1.2.3.4'], mode: 'pinned' });
      expect(p.matchesTarget({ ip: '1.2.3.4' })).to.be.true;
      expect(p.matchesTarget({ ip: '9.9.9.9' })).to.be.false;
    });

    it('uses OR semantics across target types', () => {
      const p = placement({ targetIps: ['1.2.3.4'], targetOperators: ['pubkey1'], mode: 'candidate' });
      expect(p.matchesTarget({ ip: '1.2.3.4' })).to.be.true;
      expect(p.matchesTarget({ operator: 'pubkey1' })).to.be.true;
      expect(p.matchesTarget({ ip: '9.9.9.9', operator: 'unknown' })).to.be.false;
    });

    it('matches an IP target as a node address: a bare IP is that IP at the default API port', () => {
      const p = placement({ targetIps: ['1.2.3.4', '5.6.7.8:16197'], mode: 'candidate' });
      expect(p.matchesTarget({ ip: '1.2.3.4:16127' })).to.be.true;
      expect(p.matchesTarget({ ip: '1.2.3.4:16197' }), 'another port is another node').to.be.false;
      expect(p.matchesTarget({ ip: '5.6.7.8:16197' })).to.be.true;
      expect(p.matchesTarget({ ip: '5.6.7.8' }), 'the bare IP is the default port').to.be.false;
    });

    it('returns false when targets set but no matching identity provided', () => {
      const p = placement({ targetIps: ['1.2.3.4'], mode: 'candidate' });
      expect(p.matchesTarget({})).to.be.false;
      expect(p.matchesTarget({ outpoint: 'abc:0' })).to.be.false;
    });
  });

  describe('isPinnedTo', () => {
    it('returns false when no targets set — untargeted is never pinned, even though matchesTarget is vacuously true', () => {
      expect(Placement.none().matchesTarget({ ip: '1.2.3.4' })).to.be.true;
      expect(Placement.none().isPinnedTo({ ip: '1.2.3.4' })).to.be.false;
    });

    it('returns true when targets are set and the node matches one', () => {
      const p = placement({ targetIps: ['1.2.3.4'], mode: 'pinned' });
      expect(p.isPinnedTo({ ip: '1.2.3.4' })).to.be.true;
      expect(p.isPinnedTo({ ip: '9.9.9.9' })).to.be.false;
    });

    it('matches a pinned IP as a node address, like matchesTarget', () => {
      const p = placement({ targetIps: ['1.2.3.4'], mode: 'pinned' });
      expect(p.isPinnedTo({ ip: '1.2.3.4:16127' })).to.be.true;
      expect(p.isPinnedTo({ ip: '1.2.3.4:16197' })).to.be.false;
    });
  });

  describe('matches', () => {
    const euNode = { hasStaticIp: true, isDataCenter: true, location: { continent: 'EU', country: 'DE', region: 'DE-BY' } };
    const usNode = { hasStaticIp: false, isDataCenter: false, location: { continent: 'NA', country: 'US', region: 'US-CA' } };
    const cnNode = { hasStaticIp: true, isDataCenter: true, location: { continent: 'AS', country: 'CN' } };

    describe('no constraints', () => {
      it('matches any node', () => {
        const p = Placement.none();
        expect(p.matches(euNode)).to.be.true;
        expect(p.matches(usNode)).to.be.true;
        expect(p.matches(cnNode)).to.be.true;
      });
    });

    describe('staticIp', () => {
      it('rejects node without static IP', () => {
        const p = placement({ staticIp: true });
        expect(p.matches(usNode)).to.be.false;
      });

      it('accepts node with static IP', () => {
        const p = placement({ staticIp: true });
        expect(p.matches(euNode)).to.be.true;
      });
    });

    describe('dataCenter', () => {
      it('rejects node not in data center', () => {
        const p = placement({ dataCenter: true });
        expect(p.matches(usNode)).to.be.false;
      });

      it('accepts node in data center', () => {
        const p = placement({ dataCenter: true });
        expect(p.matches(euNode)).to.be.true;
      });
    });

    describe('geoAllow only (whitelist)', () => {
      it('accepts node in allowed continent', () => {
        const p = placement({ geoAllow: [{ continent: 'EU' }] });
        expect(p.matches(euNode)).to.be.true;
      });

      it('rejects node not in allowed continent', () => {
        const p = placement({ geoAllow: [{ continent: 'EU' }] });
        expect(p.matches(usNode)).to.be.false;
      });

      it('matches by country', () => {
        const p = placement({ geoAllow: [{ continent: 'EU', country: 'DE' }] });
        expect(p.matches(euNode)).to.be.true;
      });

      it('rejects wrong country in same continent', () => {
        const p = placement({ geoAllow: [{ continent: 'EU', country: 'FR' }] });
        expect(p.matches(euNode)).to.be.false;
      });

      it('matches by region', () => {
        const p = placement({ geoAllow: [{ continent: 'EU', country: 'DE', region: 'DE-BY' }] });
        expect(p.matches(euNode)).to.be.true;
      });

      it('rejects wrong region', () => {
        const p = placement({ geoAllow: [{ continent: 'EU', country: 'DE', region: 'DE-BE' }] });
        expect(p.matches(euNode)).to.be.false;
      });

      it('continent allow matches any country/region in that continent', () => {
        const p = placement({ geoAllow: [{ continent: 'EU' }] });
        expect(p.matches(euNode)).to.be.true;
      });
    });

    describe('geoDeny only (blacklist)', () => {
      it('rejects denied continent', () => {
        const p = placement({ geoDeny: [{ continent: 'AS' }] });
        expect(p.matches(cnNode)).to.be.false;
      });

      it('accepts non-denied continent', () => {
        const p = placement({ geoDeny: [{ continent: 'AS' }] });
        expect(p.matches(euNode)).to.be.true;
      });

      it('denies by country', () => {
        const p = placement({ geoDeny: [{ continent: 'AS', country: 'CN' }] });
        expect(p.matches(cnNode)).to.be.false;
      });
    });

    describe('geoAllow and geoDeny combined (whitelist with exceptions)', () => {
      it('deny takes precedence over allow', () => {
        const p = placement({
          geoAllow: [{ continent: 'EU' }],
          geoDeny: [{ continent: 'EU', country: 'DE' }],
        });
        expect(p.matches(euNode)).to.be.false;
      });

      it('allows non-denied entry in allowed continent', () => {
        const frNode = { hasStaticIp: false, isDataCenter: false, location: { continent: 'EU', country: 'FR' } };
        const p = placement({
          geoAllow: [{ continent: 'EU' }],
          geoDeny: [{ continent: 'EU', country: 'DE' }],
        });
        expect(p.matches(frNode)).to.be.true;
      });
    });

    describe('edge cases', () => {
      it('rejects node with no location when geo constraints set', () => {
        const noLocNode = { hasStaticIp: true, isDataCenter: true };
        const p = placement({ geoAllow: [{ continent: 'EU' }] });
        expect(p.matches(noLocNode)).to.be.false;
      });

      it('combined staticIp + geoAllow', () => {
        const p = placement({ staticIp: true, geoAllow: [{ continent: 'EU' }] });
        expect(p.matches(euNode)).to.be.true;
        expect(p.matches(usNode)).to.be.false;
      });
    });
  });

  describe('withDefaults', () => {
    it('fills all target/geo fields from null (mode is NOT filled — it is derived)', () => {
      const blob = Placement.withDefaults(null);
      expect(blob).to.deep.equal({
        staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null,
        targetIps: [], targetOutpoints: [], targetOperators: [],
      });
      expect(blob).to.not.have.property('mode');
    });

    it('fills missing fields on partial object', () => {
      const blob = Placement.withDefaults({ staticIp: true });
      expect(blob.staticIp).to.equal(true);
      expect(blob.targetIps).to.deep.equal([]);
      expect(blob.targetOutpoints).to.deep.equal([]);
      expect(blob.targetOperators).to.deep.equal([]);
    });

    it('preserves existing target values', () => {
      const blob = Placement.withDefaults({ targetIps: ['1.2.3.4'] });
      expect(blob.targetIps).to.deep.equal(['1.2.3.4']);
    });
  });

  describe('isDefault', () => {
    it('returns true for no constraints', () => {
      expect(Placement.none().isDefault()).to.be.true;
    });

    it('returns false when targetIps populated', () => {
      expect(placement({ targetIps: ['1.2.3.4'], mode: 'candidate' }).isDefault()).to.be.false;
    });

    it('returns false when mode is non-default even with no identities', () => {
      expect(placement({ mode: 'candidate' }).isDefault()).to.be.false;
    });

    it('returns false when geoAllow set', () => {
      expect(placement({ geoAllow: [{ continent: 'EU' }] }).isDefault()).to.be.false;
    });
  });

  describe('a partly readable geo rule', () => {
    // A legacy spec names its regions the way ip-api does, and an owner can
    // name one that no vocabulary carries — or one that is not in the country
    // they picked, which is the larger half of the real cases. The conversion
    // drops what it cannot read, so this class is only ever handed entries
    // that resolved, and every member answers.
    it('answers from the entries that resolved', () => {
      const p = placement({
        staticIp: true,
        mode: 'pinned',
        targetIps: ['1.2.3.4'],
        geoAllow: [{ continent: 'EU', country: 'FI', region: 'FI-18' }],
      });
      expect(p.geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
      expect(p.hasGeoAllow()).to.equal(true);
      expect(p.isAllowedIn({ continent: 'EU', country: 'FI', region: 'FI-18' })).to.equal(true);
      expect(p.toCanonical().geoAllow).to.have.length(1);
      expect(p.equals(p)).to.equal(true);
      expect(p.staticIp).to.equal(true);
      expect(p.mode()).to.equal('pinned');
    });
  });
});

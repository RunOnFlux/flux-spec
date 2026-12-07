import { loadBalancerFrom } from '../../src/lb/variants.js';
import { assert, expect } from 'chai';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';
import { PowerDnsLoadBalancer } from '../../src/lb/PowerDnsLoadBalancer.js';

/** @param {Partial<import('../../src/v9Types.js').PowerDnsWire>} [overrides] */
function make(overrides = {}) {
  const lb = loadBalancerFrom(
    PowerDnsLoadBalancer.withDefaults({
      provider: 'powerdns',
      ...overrides,
    }),
  );
  assert.instanceOf(lb, PowerDnsLoadBalancer);
  return lb;
}

describe('PowerDnsLoadBalancer', () => {
  it('factory constructs the correct subclass', () => {
    const lb = make();
    assert.instanceOf(lb, PowerDnsLoadBalancer);
    assert.instanceOf(lb, LoadBalancerProvider);
  });

  it('exposes provider and mode discriminators', () => {
    const lb = make();
    expect(lb.provider).to.equal('powerdns');
    expect(lb.mode).to.equal('dns');
  });

  describe('withDefaults', () => {
    it('auto-fills mode to "dns" when omitted', () => {
      const filled = PowerDnsLoadBalancer.withDefaults({ provider: 'powerdns' });
      expect(filled.mode).to.equal('dns');
    });

    // An app replicating a volume active-standby must never have every instance
    // published. The default is the single-answer mode so that saying nothing
    // cannot produce the unsafe shape.
    it('defaults strategy to "failover"', () => {
      const filled = PowerDnsLoadBalancer.withDefaults({ provider: 'powerdns' });
      expect(filled.strategy).to.equal('failover');
    });

    it('defaults ttl to 60', () => {
      const filled = PowerDnsLoadBalancer.withDefaults({ provider: 'powerdns' });
      expect(filled.ttl).to.equal(60);
    });

    it('preserves caller-supplied values', () => {
      const filled = PowerDnsLoadBalancer.withDefaults({
        provider: 'powerdns',
        strategy: 'roundRobin',
        ttl: 120,
      });
      expect(filled.strategy).to.equal('roundRobin');
      expect(filled.ttl).to.equal(120);
    });

    // Asserting the exact key set rather than the absence of particular names.
    // Everything this entry does not carry — the HAProxy request-path fields,
    // and any probe or all-unhealthy policy — is covered by the same assertion,
    // and so is whatever gets proposed next. A named-absence test only catches
    // what its author thought to name.
    //
    // Nothing here has a home for those anyway: HAProxy is not in the traffic
    // path, and the resolution layer cannot probe UDP or answer which
    // containers are running.
    it('fills exactly the fields this variant declares, and no others', () => {
      const filled = PowerDnsLoadBalancer.withDefaults({ provider: 'powerdns' });
      expect(Object.keys(filled).sort()).to.deep.equal(
        ['mode', 'provider', 'strategy', 'ttl'],
      );
    });
  });

  describe('getters', () => {
    it('exposes strategy and ttl', () => {
      const lb = make({ strategy: 'roundRobin', ttl: 120 });
      expect(lb.strategy).to.equal('roundRobin');
      expect(lb.ttl).to.equal(120);
    });

    it('customDomains is always null (override)', () => {
      const lb = make();
      expect(lb.customDomains).to.be.null;
    });

    it('getRoutedDomains returns empty array', () => {
      const lb = make();
      expect(lb.getRoutedDomains()).to.deep.equal([]);
    });
  });

  describe('serialize (sparse)', () => {
    it('omits every field at its default', () => {
      const lb = make();
      expect(lb.serialize()).to.deep.equal({
        provider: 'powerdns',
        mode: 'dns',
      });
    });

    it('includes strategy when non-default', () => {
      expect(make({ strategy: 'roundRobin' }).serialize().strategy).to.equal('roundRobin');
    });

    it('includes ttl when non-default', () => {
      expect(make({ ttl: 120 }).serialize().ttl).to.equal(120);
    });

    it('round-trips through withDefaults', () => {
      const original = make({ strategy: 'roundRobin', ttl: 300 });
      const reconstructed = loadBalancerFrom(
        PowerDnsLoadBalancer.withDefaults(original.serialize()),
      );
      expect(reconstructed.toCanonical()).to.deep.equal(original.toCanonical());
    });
  });

  describe('toCanonical', () => {
    it('returns the full entry including all defaults', () => {
      const lb = make();
      expect(lb.toCanonical()).to.deep.equal({
        provider: 'powerdns',
        mode: 'dns',
        strategy: 'failover',
        ttl: 60,
      });
    });
  });
});

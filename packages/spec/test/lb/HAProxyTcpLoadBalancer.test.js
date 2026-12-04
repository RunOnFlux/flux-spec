import { expect } from 'chai';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';
import { HAProxyTcpLoadBalancer } from '../../src/lb/HAProxyTcpLoadBalancer.js';

function make(overrides = {}) {
  return LoadBalancerProvider.from({
    provider: 'haproxy',
    mode: 'tcp',
    ...HAProxyTcpLoadBalancer.withDefaults({ provider: 'haproxy', mode: 'tcp', ...overrides }),
  });
}

describe('HAProxyTcpLoadBalancer', () => {
  it('is registered as the (haproxy, tcp) variant', () => {
    expect(LoadBalancerProvider.getVariantClass('haproxy', 'tcp')).to.equal(HAProxyTcpLoadBalancer);
  });

  it('factory constructs the correct subclass', () => {
    const lb = make();
    expect(lb).to.be.an.instanceOf(HAProxyTcpLoadBalancer);
    expect(lb).to.be.an.instanceOf(LoadBalancerProvider);
  });

  it('exposes provider and mode discriminators', () => {
    const lb = make();
    expect(lb.provider).to.equal('haproxy');
    expect(lb.mode).to.equal('tcp');
  });

  describe('withDefaults', () => {
    it('reads maxConnectionsPerServer 0 as unset, as the http variant does', () => {
      expect(HAProxyTcpLoadBalancer.withDefaults({ provider: 'haproxy', mode: 'tcp', maxConnectionsPerServer: 0 }).maxConnectionsPerServer)
        .to.equal(2000);
    });

    it('fills all top-level scalars', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({ provider: 'haproxy', mode: 'tcp' });
      expect(filled.customDomains).to.be.null;
      expect(filled.balancing).to.equal('roundrobin');
      expect(filled.stickySessions).to.be.null;
      expect(filled.healthCheck).to.be.null;
      expect(filled.maxConnectionsPerServer).to.equal(2000);
      expect(filled.drain).to.be.null;
      // Tunables: haproxy applies these to every tcp proxy whether configured
      // or not, so the resolved entry states them instead of leaving the
      // consumer to supply its own.
      expect(filled.timeouts).to.deep.equal({ connect: '5s', server: '60s', tunnel: '3600s' });
      expect(filled.retries).to.deep.equal({ count: 3, redispatch: true });
    });

    it('fills drain.waitForConnections default to true when drain is populated', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        drain: { timeout: 240 },
      });
      expect(filled.drain).to.deep.equal({
        timeout: 240,
        waitForConnections: true,
      });
    });

    it('fills drain.timeout default to 120 when drain is enabled bare ({})', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        drain: {},
      });
      expect(filled.drain).to.deep.equal({
        timeout: 120,
        waitForConnections: true,
      });
    });

    it('does NOT add scheme, managedCertificates, or backendTls (http-only)', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({ provider: 'haproxy', mode: 'tcp' });
      expect(filled).to.not.have.property('scheme');
      expect(filled).to.not.have.property('managedCertificates');
      expect(filled).to.not.have.property('backendTls');
    });

    it('fills source-IP stickySessions sub-defaults', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        stickySessions: {},
      });
      expect(filled.stickySessions).to.deep.equal({
        expire: '30m',
        tableSize: 100000,
      });
    });

    it('preserves user-set stickySessions fields', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        stickySessions: { expire: '2h', tableSize: 50000 },
      });
      expect(filled.stickySessions.expire).to.equal('2h');
      expect(filled.stickySessions.tableSize).to.equal(50000);
    });

    it('fills tcp healthCheck sub-defaults (no http-specific fields)', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        healthCheck: {},
      });
      expect(filled.healthCheck).to.deep.equal({
        interval: '5s',
        timeout: '3s',
        rise: 2,
        fall: 3,
        probe: null,
      });
      expect(filled.healthCheck).to.not.have.property('path');
      expect(filled.healthCheck).to.not.have.property('method');
      expect(filled.healthCheck).to.not.have.property('expectedStatus');
    });

    it('preserves probe send/expect when set', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        healthCheck: { probe: { send: 'PING\r\n', expect: '+PONG' } },
      });
      expect(filled.healthCheck.probe).to.deep.equal({
        send: 'PING\r\n',
        expect: '+PONG',
      });
    });

    it('fills tcp timeouts (no httpRequest)', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        timeouts: { server: '300s' },
      });
      expect(filled.timeouts).to.deep.equal({
        connect: '5s',
        server: '300s',
        tunnel: '3600s',
      });
      expect(filled.timeouts).to.not.have.property('httpRequest');
    });

    it('fills retries, which carries no retryOn in tcp mode', () => {
      const filled = HAProxyTcpLoadBalancer.withDefaults({
        provider: 'haproxy', mode: 'tcp',
        retries: { count: 2 },
      });
      // haproxy's `retry-on` is valid only in http mode and silently ignored
      // otherwise, so the tcp variant does not model it.
      expect(filled.retries).to.deep.equal({
        count: 2,
        redispatch: true,
      });
    });
  });

  describe('getRoutedDomains', () => {
    it('returns the customDomains list when set', () => {
      const lb = make({ customDomains: ['game.example.com'] });
      expect(lb.getRoutedDomains()).to.deep.equal(['game.example.com']);
    });

    it('returns empty array when customDomains is null', () => {
      const lb = make();
      expect(lb.getRoutedDomains()).to.deep.equal([]);
    });
  });

  describe('toCanonical', () => {
    it('returns a flat plain object with provider, mode, and all fields', () => {
      const lb = make({ customDomains: ['game.example.com'], balancing: 'leastconn' });
      const canonical = lb.toCanonical();
      expect(canonical.provider).to.equal('haproxy');
      expect(canonical.mode).to.equal('tcp');
      expect(canonical.customDomains).to.deep.equal(['game.example.com']);
      expect(canonical.balancing).to.equal('leastconn');
      expect(canonical).to.not.have.property('config'); // no nesting
      expect(canonical).to.not.have.property('scheme'); // http-only
      expect(canonical).to.not.have.property('backendTls'); // http-only
    });
  });
});

import { expect } from 'chai';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';
// Side-effect imports — register variants with the factory
import '../../src/lb/HAProxyHttpLoadBalancer.js';
import '../../src/lb/HAProxyTcpLoadBalancer.js';
import '../../src/lb/PowerDnsLoadBalancer.js';

describe('LoadBalancerProvider (base + factory)', () => {
  describe('factory', () => {
    it('resolves (haproxy, http) variant', () => {
      const lb = LoadBalancerProvider.from({ provider: 'haproxy', mode: 'http' });
      expect(lb.provider).to.equal('haproxy');
      expect(lb.mode).to.equal('http');
    });

    it('resolves (haproxy, tcp) variant', () => {
      const lb = LoadBalancerProvider.from({ provider: 'haproxy', mode: 'tcp' });
      expect(lb.provider).to.equal('haproxy');
      expect(lb.mode).to.equal('tcp');
    });

    it('throws for unknown (provider, mode) pair', () => {
      expect(() => LoadBalancerProvider.from({ provider: 'nginx', mode: 'http' }))
        .to.throw('unknown variant');
    });

    it('throws for unknown mode', () => {
      expect(() => LoadBalancerProvider.from({ provider: 'haproxy', mode: 'udp' }))
        .to.throw('unknown variant');
    });

    it('throws for missing provider', () => {
      expect(() => LoadBalancerProvider.from({ mode: 'http' }))
        .to.throw('missing provider');
    });

    it('throws for missing mode', () => {
      expect(() => LoadBalancerProvider.from({ provider: 'haproxy' }))
        .to.throw('missing mode');
    });

    it('throws for null entry', () => {
      expect(() => LoadBalancerProvider.from(null))
        .to.throw('missing provider');
    });
  });

  describe('abstract base', () => {
    it('cannot be instantiated directly', () => {
      expect(() => new LoadBalancerProvider({ provider: 'x', mode: 'y' }))
        .to.throw('abstract');
    });
  });

  describe('fillDefaults dispatch', () => {
    it('dispatches to (haproxy, http) variant', () => {
      const filled = LoadBalancerProvider.fillDefaults({ provider: 'haproxy', mode: 'http' });
      expect(filled.scheme).to.equal('httpsRedirect'); // http-only field present
    });

    it('dispatches to (haproxy, tcp) variant', () => {
      const filled = LoadBalancerProvider.fillDefaults({ provider: 'haproxy', mode: 'tcp' });
      expect(filled).to.not.have.property('scheme'); // http-only field absent
    });

    it('passes through entries with unknown provider/mode unchanged', () => {
      const entry = { provider: 'unknown', mode: 'x' };
      const result = LoadBalancerProvider.fillDefaults(entry);
      expect(result).to.equal(entry);
    });
  });

  describe('equals', () => {
    const lb = (entry) => LoadBalancerProvider.from(LoadBalancerProvider.fillDefaults(structuredClone(entry)));
    const http = { provider: 'haproxy', mode: 'http', healthCheck: { path: '/healthz' }, drain: { timeout: 120 } };

    it('is true for the same entry, the defaults it leaves out included', () => {
      expect(lb(http).equals(lb(http))).to.equal(true);
      expect(lb({ provider: 'haproxy', mode: 'http' }).equals(lb({ provider: 'haproxy', mode: 'http', balancing: 'roundrobin' }))).to.equal(true);
    });

    it('is false when a field differs, at the top or nested', () => {
      expect(lb(http).equals(lb({ ...http, balancing: 'leastconn' }))).to.equal(false);
      expect(lb(http).equals(lb({ ...http, healthCheck: { path: '/ready' } }))).to.equal(false);
      expect(lb(http).equals(lb({ ...http, drain: { timeout: 300 } }))).to.equal(false);
    });

    it('is false across variants', () => {
      expect(lb({ provider: 'haproxy', mode: 'http' }).equals(lb({ provider: 'haproxy', mode: 'tcp' }))).to.equal(false);
      expect(lb({ provider: 'powerdns' }).equals(lb({ provider: 'haproxy', mode: 'tcp' }))).to.equal(false);
    });

    it('is false for anything that is not a provider, its own canonical form included', () => {
      expect(lb(http).equals(null)).to.equal(false);
      expect(lb(http).equals(lb(http).toCanonical())).to.equal(false);
    });
  });
});

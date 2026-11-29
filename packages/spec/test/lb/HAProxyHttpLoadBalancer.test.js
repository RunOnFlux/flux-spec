import { expect } from 'chai';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';
import { HAProxyHttpLoadBalancer } from '../../src/lb/HAProxyHttpLoadBalancer.js';

function make(overrides = {}) {
  return LoadBalancerProvider.from({
    provider: 'haproxy',
    mode: 'http',
    ...HAProxyHttpLoadBalancer.fillDefaults({ provider: 'haproxy', mode: 'http', ...overrides }),
  });
}

describe('HAProxyHttpLoadBalancer', () => {
  it('is registered as the (haproxy, http) variant', () => {
    expect(LoadBalancerProvider.getVariantClass('haproxy', 'http')).to.equal(HAProxyHttpLoadBalancer);
  });

  it('factory constructs the correct subclass', () => {
    const lb = make();
    expect(lb).to.be.an.instanceOf(HAProxyHttpLoadBalancer);
    expect(lb).to.be.an.instanceOf(LoadBalancerProvider);
  });

  it('exposes provider and mode discriminators', () => {
    const lb = make();
    expect(lb.provider).to.equal('haproxy');
    expect(lb.mode).to.equal('http');
  });

  describe('fillDefaults', () => {
    it('materializes tunable sub-objects and leaves toggles nullable', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({ provider: 'haproxy', mode: 'http' });
      expect(filled.customDomains).to.be.null;
      expect(filled.managedCertificates).to.equal(false);
      expect(filled.scheme).to.equal('httpsRedirect');
      expect(filled.balancing).to.equal('roundrobin');
      // Toggles — null means the feature is not in use, populated means
      // different haproxy codepath. Do not materialize.
      expect(filled.stickySessions).to.be.null;
      expect(filled.healthCheck).to.be.null;
      expect(filled.backendTls).to.be.null;
      expect(filled.drain).to.be.null;
      // Tunables — always applied when haproxy serves traffic, so populated
      // with real defaults that match haproxy's builtins.
      expect(filled.timeouts).to.deep.equal({
        connect: '5s',
        server: '60s',
        httpRequest: '10s',
        tunnel: '3600s',
      });
      expect(filled.retries).to.deep.equal({
        count: 3,
        retryOn: ['conn-failure'],
        redispatch: true,
      });
      expect(filled.maxConnectionsPerServer).to.equal(2000);
    });

    it('fills stickySessions sub-defaults when non-null', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        stickySessions: {},
      });
      expect(filled.stickySessions).to.deep.equal({
        cookieName: 'SRVID',
        maxIdle: '30m',
        maxLife: '8h',
      });
    });

    it('preserves user-set stickySessions fields', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        stickySessions: { cookieName: 'MYSESS', maxIdle: '1h' },
      });
      expect(filled.stickySessions.cookieName).to.equal('MYSESS');
      expect(filled.stickySessions.maxIdle).to.equal('1h');
      expect(filled.stickySessions.maxLife).to.equal('8h'); // default
    });

    it('fills healthCheck sub-defaults when non-null', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        healthCheck: { path: '/health' },
      });
      expect(filled.healthCheck).to.deep.equal({
        path: '/health',
        method: 'GET',
        expectedStatus: '200-399',
        expectString: null,
        interval: '5s',
        timeout: '3s',
        rise: 2,
        fall: 3,
      });
    });

    it('fills timeouts sub-defaults', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        timeouts: { server: '120s' },
      });
      expect(filled.timeouts).to.deep.equal({
        connect: '5s',
        server: '120s',
        httpRequest: '10s',
        tunnel: '3600s',
      });
    });

    it('fills retries sub-defaults', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        retries: { count: 3 },
      });
      expect(filled.retries).to.deep.equal({
        count: 3,
        retryOn: ['conn-failure'],
        redispatch: true,
      });
    });

    it('fills backendTls sub-defaults when non-null', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        backendTls: {},
      });
      expect(filled.backendTls).to.deep.equal({
        verify: 'required',
        reload: { action: 'signal', signal: 'SIGHUP' },
      });
    });

    it('preserves user-set backendTls.verify, and materializes reload as null', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        backendTls: { verify: 'none' },
      });
      // Canonical carries every field. verify:none has no managed cert to
      // rotate, so null — the schema's own word for "not set" — is the only
      // value it can take, and validateSemantics refuses any other.
      expect(filled.backendTls).to.deep.equal({ verify: 'none', reload: null });
    });

    it('preserves an owner-set backendTls.reload signal', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        backendTls: { verify: 'required', reload: { action: 'signal', signal: 'SIGUSR1' } },
      });
      expect(filled.backendTls.reload).to.deep.equal({ action: 'signal', signal: 'SIGUSR1' });
    });

    it('preserves an explicit backendTls.reload: null (self-watch)', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        backendTls: { verify: 'required', reload: null },
      });
      expect(filled.backendTls.reload).to.equal(null);
    });

    it('preserves a restart reload reaction', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        backendTls: { verify: 'required', reload: { action: 'restart' } },
      });
      expect(filled.backendTls.reload).to.deep.equal({ action: 'restart' });
    });

    it('does NOT add an enabled field to toggles', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        stickySessions: {},
        healthCheck: {},
        backendTls: {},
      });
      expect(filled.stickySessions).to.not.have.property('enabled');
      expect(filled.healthCheck).to.not.have.property('enabled');
      expect(filled.backendTls).to.not.have.property('enabled');
    });

    it('fills drain.waitForConnections default to true when drain is populated', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        drain: { timeout: 180 },
      });
      expect(filled.drain).to.deep.equal({
        timeout: 180,
        waitForConnections: true,
      });
    });

    it('fills drain.timeout default to 120 when drain is enabled bare ({})', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        drain: {},
      });
      expect(filled.drain).to.deep.equal({
        timeout: 120,
        waitForConnections: true,
      });
    });

    it('preserves user-set drain.waitForConnections=false', () => {
      const filled = HAProxyHttpLoadBalancer.fillDefaults({
        provider: 'haproxy', mode: 'http',
        drain: { timeout: 300, waitForConnections: false },
      });
      expect(filled.drain).to.deep.equal({
        timeout: 300,
        waitForConnections: false,
      });
    });
  });

  describe('getRoutedDomains', () => {
    it('returns the customDomains list when set', () => {
      const lb = make({ customDomains: ['a.com', 'b.com'] });
      expect(lb.getRoutedDomains()).to.deep.equal(['a.com', 'b.com']);
    });

    it('returns empty array when customDomains is null', () => {
      const lb = make();
      expect(lb.getRoutedDomains()).to.deep.equal([]);
    });
  });

  describe('toCanonical', () => {
    it('returns a flat plain object with provider, mode, and all fields', () => {
      const lb = make({ customDomains: ['myapp.com'], managedCertificates: true });
      const canonical = lb.toCanonical();
      expect(canonical.provider).to.equal('haproxy');
      expect(canonical.mode).to.equal('http');
      expect(canonical.customDomains).to.deep.equal(['myapp.com']);
      expect(canonical.managedCertificates).to.equal(true);
      expect(canonical.scheme).to.equal('httpsRedirect');
      expect(canonical).to.not.have.property('config'); // no nesting
    });
  });
});

import { assert, expect } from 'chai';
import { LegacyHttpRoute } from '../../src/lb/LegacyHttpRoute.js';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';

const entry = () => ({
  provider: /** @type {const} */ ('haproxy'),
  mode: /** @type {const} */ ('http'),
  customDomains: ['a.example.com'],
  managedCertificates: true,
});

describe('LegacyHttpRoute', () => {
  it('is a load balancer that answers the route a legacy spec states', () => {
    const route = new LegacyHttpRoute(entry());
    assert.instanceOf(route, LoadBalancerProvider);
    expect([route.provider, route.mode, route.managedCertificates]).to.deep.equal(['haproxy', 'http', true]);
    expect(route.customDomains).to.deep.equal(['a.example.com']);
    expect(route.getRoutedDomains()).to.deep.equal(['a.example.com']);
    expect(new LegacyHttpRoute({ ...entry(), customDomains: null }).getRoutedDomains()).to.deep.equal([]);
  });

  it('states nothing a legacy spec does not: every v9 setting is undefined', () => {
    const route = new LegacyHttpRoute(entry());
    for (const setting of ['balancing', 'stickySessions', 'healthCheck', 'timeouts', 'retries', 'maxConnectionsPerServer', 'drain']) {
      expect(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (route))[setting], setting).to.equal(undefined);
    }
  });

  it('writes exactly the four fields it states, in both forms', () => {
    const route = new LegacyHttpRoute(entry());
    expect(route.toCanonical()).to.deep.equal(entry());
    expect(route.serialize()).to.deep.equal(entry());
  });

  it('equals a route stating the same, and only that', () => {
    expect(new LegacyHttpRoute(entry()).equals(new LegacyHttpRoute(entry()))).to.equal(true);
    expect(new LegacyHttpRoute(entry()).equals(new LegacyHttpRoute({ ...entry(), customDomains: null }))).to.equal(false);
  });
});

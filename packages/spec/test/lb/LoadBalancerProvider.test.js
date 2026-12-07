import { assert, expect } from 'chai';
import { loadBalancerFrom, loadBalancingWithDefaults } from '../../src/lb/variants.js';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';

/**
 * An entry carrying only what the factory dispatches on, standing in for the
 * full canonical entry: the factory and the getters read here ask nothing else.
 * @param {{provider: 'haproxy', mode: 'http' | 'tcp'}} entry
 */
const dispatchOnly = (entry) => /** @type {import('../../src/v9Types.js').LoadBalancingEntryData} */ (entry);

describe('LoadBalancerProvider (base + factory)', () => {
  describe('factory', () => {
    it('resolves (haproxy, http) variant', () => {
      const lb = loadBalancerFrom(dispatchOnly({ provider: 'haproxy', mode: 'http' }));
      expect(lb.provider).to.equal('haproxy');
      expect(lb.mode).to.equal('http');
    });

    it('resolves (haproxy, tcp) variant', () => {
      const lb = loadBalancerFrom(dispatchOnly({ provider: 'haproxy', mode: 'tcp' }));
      expect(lb.provider).to.equal('haproxy');
      expect(lb.mode).to.equal('tcp');
    });

    it('throws for unknown (provider, mode) pair', () => {
      // @ts-expect-error a caller in plain JavaScript can name an unknown provider
      expect(() => loadBalancerFrom({ provider: 'nginx', mode: 'http' }))
        .to.throw('unknown variant');
    });

    it('throws for unknown mode', () => {
      // @ts-expect-error a caller in plain JavaScript can name an unknown mode
      expect(() => loadBalancerFrom({ provider: 'haproxy', mode: 'udp' }))
        .to.throw('unknown variant');
    });

    it('throws for missing provider', () => {
      // @ts-expect-error a caller in plain JavaScript can leave out the provider
      expect(() => loadBalancerFrom({ mode: 'http' }))
        .to.throw('missing provider');
    });

    it('throws for missing mode', () => {
      // @ts-expect-error a caller in plain JavaScript can leave out the mode
      expect(() => loadBalancerFrom({ provider: 'haproxy' }))
        .to.throw('missing mode');
    });

    it('throws for null entry', () => {
      // @ts-expect-error a caller in plain JavaScript can pass null
      expect(() => loadBalancerFrom(null))
        .to.throw('missing provider');
    });
  });

  describe('abstract base', () => {
    it('cannot be instantiated directly', () => {
      // @ts-expect-error a caller in plain JavaScript can construct the abstract base with an unknown variant
      expect(() => new LoadBalancerProvider({ provider: 'x', mode: 'y' }))
        .to.throw('abstract');
    });
  });

  describe('withDefaults dispatch', () => {
    it('dispatches to (haproxy, http) variant', () => {
      const filled = loadBalancingWithDefaults({ provider: 'haproxy', mode: 'http' });
      assert(filled.provider === 'haproxy' && filled.mode === 'http');
      expect(filled.scheme).to.equal('httpsRedirect'); // http-only field present
    });

    it('dispatches to (haproxy, tcp) variant', () => {
      const filled = loadBalancingWithDefaults({ provider: 'haproxy', mode: 'tcp' });
      expect(filled).to.not.have.property('scheme'); // http-only field absent
    });

  });

  describe('equals', () => {
    /** @param {import('../../src/v9Types.js').LoadBalancingEntryWire} entry */
    const lb = (entry) => loadBalancerFrom(loadBalancingWithDefaults(structuredClone(entry)));
    /** @type {import('../../src/v9Types.js').HAProxyHttpWire} */
    const http = { provider: 'haproxy', mode: 'http', healthCheck: { path: '/healthz' }, drain: { timeout: 120 } };

    it('is true for the same entry, the defaults it leaves out included', () => {
      expect(lb(http).equals(lb(http))).to.equal(true);
      expect(lb({ provider: 'haproxy', mode: 'http' }).equals(lb({ provider: 'haproxy', mode: 'http', balancing: 'roundrobin' }))).to.equal(true);
    });

    it('is false when a field differs, at the top or nested', () => {
      /** @type {import('../../src/v9Types.js').HAProxyHttpWire} */
      const leastconn = { ...http, balancing: 'leastconn' };
      expect(lb(http).equals(lb(leastconn))).to.equal(false);
      expect(lb(http).equals(lb({ ...http, healthCheck: { path: '/ready' } }))).to.equal(false);
      expect(lb(http).equals(lb({ ...http, drain: { timeout: 300 } }))).to.equal(false);
    });

    it('is false across variants', () => {
      expect(lb({ provider: 'haproxy', mode: 'http' }).equals(lb({ provider: 'haproxy', mode: 'tcp' }))).to.equal(false);
      expect(lb({ provider: 'powerdns' }).equals(lb({ provider: 'haproxy', mode: 'tcp' }))).to.equal(false);
    });

    it('is false for anything that is not a provider, its own canonical form included', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(lb(http).equals(null)).to.equal(false);
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(lb(http).equals(lb(http).toCanonical())).to.equal(false);
    });
  });
});

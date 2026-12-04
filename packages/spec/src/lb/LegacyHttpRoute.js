import { LoadBalancerProvider } from './LoadBalancerProvider.js';
import { brandClass } from '../identity.js';

/**
 * A route as a v1-v8 spec states one: an http route through haproxy, to the custom
 * domains the spec names, with the platform's managed certificate.
 *
 * It holds exactly that. The settings a v9 entry carries (scheme, balancing,
 * timeouts, retries, sticky sessions, health check, drain, backend TLS) answer
 * undefined: a legacy spec states none of them, and filling in v9's defaults would
 * declare settings the owner never chose. Its canonical and serialized forms are the
 * four fields it states.
 *
 * Not a registered variant: `LoadBalancerProvider.from` builds v9 entries, and a
 * legacy component builds this itself.
 *
 * @extends {LoadBalancerProvider<import('./types.js').LegacyRouteEntry>}
 */
export class LegacyHttpRoute extends LoadBalancerProvider {
  /**
   * @returns {string[]|null} frozen; null when the route names no custom domain
   * @override
   */
  get customDomains() { return this._field('customDomains'); }

  /** @returns {boolean} */
  get managedCertificates() { return this._field('managedCertificates'); }

  /**
   * @returns {import('./types.js').LegacyRouteEntry} the same four fields: a legacy route has no defaults to omit
   * @override
   */
  serialize() { return this.toCanonical(); }
}

brandClass(LegacyHttpRoute, 'LegacyHttpRoute');

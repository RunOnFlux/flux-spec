import { LoadBalancerProvider } from './LoadBalancerProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';

/**
 * A powerdns entry's canonical form.
 * @typedef {Object} PowerDnsEntry
 * @property {'powerdns'} provider
 * @property {'dns'} mode
 * @property {'failover'|'roundRobin'} strategy
 * @property {number} ttl - seconds
 */

/**
 * A powerdns entry's sparse form: an absent field takes its default.
 * @typedef {Object} PowerDnsWire
 * @property {'powerdns'} provider
 * @property {'dns'} [mode]
 * @property {'failover'|'roundRobin'} [strategy]
 * @property {number} [ttl] - seconds
 */

/**
 * PowerDNS DNS-based load balancer.
 *
 * Implements the (powerdns, dns) variant: no HAProxy in the traffic
 * path. PowerDNS answers for the app FQDN with the public node IPs of
 * instances the platform considers eligible, and clients connect to the
 * backend directly.
 *
 * Key differences from the HAProxy variants:
 *   - No `mode` split — PowerDNS is protocol-agnostic. The `mode` field
 *     carries the constant "dns" purely to keep the (provider, mode)
 *     dispatch pattern uniform with the HAProxy variants.
 *   - No `customDomains` — customer CNAMEs their owned domain to the
 *     platform FQDN at their own registrar; PowerDNS serves only the
 *     `*.app.runonflux.io` zone. Nothing to wire platform-side.
 *   - No `managedCertificates` — platform has no HAProxy frontend here
 *     to terminate TLS on. The app handles its own TLS.
 *   - No `stickySessions` — not representable at the DNS layer. DNS sees
 *     the resolver, not the client, so nothing here can pin a session.
 *   - No `backendTls` — no backend proxy exists.
 *   - No `scheme` / `balancing` / HAProxy timeouts — PowerDNS doesn't
 *     sit in the request path and has no equivalent knobs.
 *
 * What DNS cannot express, and why this shape is what it is:
 *   A and AAAA records carry an address and nothing else — no rank, no
 *   weight, no port. RFC 1034 §3.6 states the order of records in a set
 *   "is not significant, and need not be preserved", and resolvers do
 *   reorder them in transit. So there is no "primary plus ranked
 *   secondaries" to offer: a preference can only be expressed by
 *   publishing one answer and changing it. That is what `failover` is.
 *   Weights are absent for a different reason — an owner does not choose
 *   or know which nodes their app lands on, so there is nothing stable to
 *   attach a weight to.
 *
 * No health check, deliberately:
 *   The resolution layer can only probe TCP and HTTP, so it cannot see a
 *   UDP service at all — and UDP is what most of the apps that want to
 *   bypass a proxy actually speak. Probing from the DNS layer would also
 *   make this entry responsible for deciding which containers are
 *   running, which is a question the platform answers better and in one
 *   place. This entry publishes what the platform places and forms no
 *   opinion of its own on which containers are running.
 *
 *   With no probe there is also no "all unhealthy" condition, so there is
 *   no policy field for one.
 *
 * Fields:
 *   - strategy: "failover" | "roundRobin"
 *       How many answers come back.
 *         failover   — one answer (default). The instance the platform
 *                      elected. A component that replicates a volume
 *                      active-standby only ever runs one instance, so
 *                      this is the only coherent choice for one — see
 *                      FluxAppSpecV9.validateSemantics, which rejects the
 *                      other.
 *         roundRobin — every placed instance, as a multi-value RRset.
 *                      This does not balance load: RRset order is not
 *                      preserved (RFC 1034 §3.6) and resolvers rotate it
 *                      unevenly, so the split is chosen by whichever
 *                      resolver the client happens to use. What it does
 *                      buy is client-side failover — a client holding
 *                      every address can move to another without waiting
 *                      out the TTL, which no single-answer mode allows.
 *                      Only worth choosing when the instances are
 *                      genuinely interchangeable.
 *
 *       Geographic and randomized selection are not offered: both need
 *       the resolution layer to know which candidates are alive. Adding an
 *       enum value later invalidates no spec written against this one.
 *   - ttl: integer seconds, 60..300
 *       DNS record TTL, and the floor on how fast any change reaches
 *       clients. 60 is the minimum because nothing below it buys
 *       anything: major browsers clamp short TTLs up to about a minute
 *       regardless of what is published, several public resolvers
 *       enforce their own floor at or above it, and the share of
 *       resolvers that override a TTL outright rises as it shortens.
 *       Above 300 the record outlives the failure it is meant to route
 *       around.
 *
 * Schema branch: `$defs/powerdnsDns` in v9/{submission,canonical}.schema.js.
 */
export class PowerDnsLoadBalancer extends LoadBalancerProvider {
  /**
   * Default values for the powerdns-dns entry.
   *
   * `strategy` defaults to the single-answer mode. Publishing every
   * instance of an app whose premise is a single writer on a shared
   * volume is the one genuinely damaging outcome available here, so it
   * must not be what an owner gets by saying nothing.
   *
   * @type {Readonly<Pick<PowerDnsEntry, 'strategy'|'ttl'>>}
   */
  static DEFAULTS = deepFreeze({
    strategy: 'failover',
    ttl: 60,
  });

  // ── PowerDNS-specific field getters ──────────────────────────────────

  /** @returns {'failover'|'roundRobin'} */
  get strategy() { return this._field('strategy'); }

  /** @returns {number} DNS TTL in seconds */
  get ttl() { return this._field('ttl'); }

  // ── Provider-agnostic overrides ──────────────────────────────────────

  /**
   * PowerDNS mode does not support platform-known custom domains.
   * Customers CNAME their owned domain to the platform FQDN at their
   * own registrar; nothing is routed host-header-wise platform-side.
   *
   * @returns {null}
   */
  get customDomains() { return null; }

  /**
   * No domains are routed by this entry — the platform FQDN is the only
   * name PowerDNS answers for, and cross-component uniqueness checks
   * don't apply.
   *
   * @returns {string[]}
   */
  getRoutedDomains() { return []; }

  // ── Defaults ─────────────────────────────────────────────────────────

  /**
   * Fill defaults for a sparse powerdns-dns entry.
   *
   * @param {PowerDnsWire} entry
   * @returns {PowerDnsEntry}
   */
  static fillDefaults(entry) {
    const d = PowerDnsLoadBalancer.DEFAULTS;
    const filled = { ...entry };

    // Auto-fill mode so submission specs can omit it (canonical requires it).
    if (filled.mode === undefined) filled.mode = 'dns';

    if (filled.strategy === undefined) filled.strategy = d.strategy;
    if (filled.ttl === undefined) filled.ttl = d.ttl;

    return /** @type {PowerDnsEntry} */ (filled);
  }

  // ── Sparse serialization ─────────────────────────────────────────────

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Discriminators (`provider`, `mode`) always emitted.
   *
   * @returns {PowerDnsWire}
   */
  serialize() {
    const d = PowerDnsLoadBalancer.DEFAULTS;
    const out = /** @type {PowerDnsWire} */ ({
      provider: this._field('provider'),
      mode: this._field('mode'),
    });
    if (!deepEqual(this.strategy, d.strategy)) out.strategy = this.strategy;
    if (!deepEqual(this.ttl, d.ttl)) out.ttl = this.ttl;
    return out;
  }
}

LoadBalancerProvider.registerVariant('powerdns', 'dns', PowerDnsLoadBalancer);

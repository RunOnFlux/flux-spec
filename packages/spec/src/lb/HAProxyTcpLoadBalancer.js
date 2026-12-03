import { LoadBalancerProvider } from './LoadBalancerProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';

/** @typedef {import('./LoadBalancerProvider.js').LbDrain} LbDrain */

/** @typedef {'roundrobin'|'leastconn'|'source'|'random'} TcpBalancing */

/**
 * Source-address affinity.
 * @typedef {Object} TcpStickySessions
 * @property {string} expire - a duration, e.g. "30m"
 * @property {number} tableSize - entries the stick table holds
 */

/**
 * An application-level probe: bytes sent and a reply expected.
 * @typedef {{send: string, expect: string}} TcpProbe
 */

/**
 * A TCP check of each backend.
 * @typedef {Object} TcpHealthCheck
 * @property {string} interval - a duration, e.g. "5s"
 * @property {string} timeout - a duration
 * @property {number} rise - consecutive passes that mark a backend up
 * @property {number} fall - consecutive failures that mark a backend down
 * @property {TcpProbe|null} probe - null for a connect-only check
 */

/**
 * Durations, e.g. "5s".
 * @typedef {{connect: string, server: string, tunnel: string}} TcpTimeouts
 */

/** @typedef {{count: number, redispatch: boolean}} TcpRetries */

/**
 * A haproxy tcp entry's canonical form.
 * @typedef {Object} HAProxyTcpEntry
 * @property {'haproxy'} provider
 * @property {'tcp'} mode
 * @property {string[]|null} customDomains
 * @property {TcpBalancing} balancing
 * @property {number} maxConnectionsPerServer - concurrent connections per backend
 * @property {TcpTimeouts} timeouts
 * @property {TcpRetries} retries
 * @property {TcpStickySessions|null} stickySessions - null when off
 * @property {TcpHealthCheck|null} healthCheck - null when off
 * @property {LbDrain|null} drain - null when off
 */

/**
 * A haproxy tcp entry's sparse form: an absent field takes its default, and a
 * toggle present as an object is on with its absent sub-fields at theirs.
 * @typedef {Object} HAProxyTcpWire
 * @property {'haproxy'} provider
 * @property {'tcp'} mode
 * @property {string[]|null} [customDomains]
 * @property {TcpBalancing} [balancing]
 * @property {number} [maxConnectionsPerServer]
 * @property {Partial<TcpTimeouts>|null} [timeouts] - null reads as absent
 * @property {Partial<TcpRetries>|null} [retries] - null reads as absent
 * @property {Partial<TcpStickySessions>|null} [stickySessions]
 * @property {Partial<TcpHealthCheck>|null} [healthCheck]
 * @property {Partial<LbDrain>|null} [drain]
 */

/**
 * HAProxy TCP-mode load balancer (pure passthrough).
 *
 * Implements the (haproxy, tcp) variant: HAProxy accepts TCP connections
 * on the configured port and proxies bytes to the backend without touching
 * the TLS layer. Source-IP affinity via stick-table, optional application-
 * level health check via tcp-check send/expect.
 *
 * Differences from the http variant:
 *   - No `scheme` (HTTP-only concept)
 *   - No `managedCertificates` — HAProxy isn't terminating TLS
 *   - No `backendTls` — HAProxy isn't doing the TLS handshake to the backend
 *   - `balancing` enum excludes `uri` (HTTP-only)
 *   - `stickySessions` uses source-IP affinity (`expire`, `tableSize`)
 *   - `healthCheck` is TCP probe (no `path`/`method`/`expectedStatus`)
 *   - `timeouts` has no `httpRequest`
 *   - `retries` has no `retryOn` — haproxy's `retry-on` is valid only in http
 *     mode and is silently ignored otherwise, so modelling it here would
 *     promise behaviour the proxy never delivers
 *   - `maxConnectionsPerServer` counts connections, not multiplexed requests
 *
 * Schema branch: `$defs/haproxyTcp` in v9/{submission,canonical}.schema.js.
 */
export class HAProxyTcpLoadBalancer extends LoadBalancerProvider {
  /**
   * Default values for the haproxy-tcp entry. Same conventions as
   * HAProxyHttpLoadBalancer.DEFAULTS — top-level scalars keyed by name,
   * toggle sub-defaults under `*Inner` keys.
   *
   * `maxConnectionsPerServer` counts real sockets here; in the http variant
   * the same field limits concurrent REQUESTS, which multiplex over fewer
   * connections. Haproxy uses one `maxconn` keyword for both and documents
   * the difference, so the spec mirrors its vocabulary.
   *
   * @type {Readonly<Omit<HAProxyTcpEntry, 'provider'|'mode'> & {
   *   stickySessionsInner: TcpStickySessions,
   *   healthCheckInner: TcpHealthCheck,
   *   drainInner: LbDrain,
   * }>}
   */
  static DEFAULTS = deepFreeze({
    customDomains: null,
    balancing: 'roundrobin',
    maxConnectionsPerServer: 2000,
    stickySessions: null,
    stickySessionsInner: {
      expire: '30m',
      tableSize: 100000,
    },
    healthCheck: null,
    healthCheckInner: {
      interval: '5s',
      timeout: '3s',
      rise: 2,
      fall: 3,
      probe: null,
    },
    // Tunables: haproxy applies connect/server/tunnel timeouts and the retry
    // count to every tcp proxy whether or not they are configured, so the
    // resolved spec states them rather than deferring to the operator's config.
    timeouts: {
      connect: '5s',
      server: '60s',
      tunnel: '3600s',
    },
    retries: {
      count: 3,
      redispatch: true,
    },
    drain: null,
    drainInner: {
      timeout: 120,
      waitForConnections: true,
    },
  });

  // All field getters (customDomains, balancing, stickySessions, healthCheck,
  // timeouts, retries, maxConnectionsPerServer, getRoutedDomains) are
  // inherited from LoadBalancerProvider. TCP has no additional getters.

  // ── Defaults ─────────────────────────────────────────────────────────

  /**
   * Fill defaults for a sparse haproxyTcp entry. Mutable defaults are
   * cloned so the returned entry never holds a reference into frozen
   * DEFAULTS.
   *
   * @param {HAProxyTcpWire} entry
   * @returns {HAProxyTcpEntry}
   */
  static fillDefaults(entry) {
    const d = HAProxyTcpLoadBalancer.DEFAULTS;
    const filled = { ...entry };

    // Top-level scalars
    if (filled.customDomains === undefined) filled.customDomains = d.customDomains;
    if (filled.balancing === undefined) filled.balancing = d.balancing;
    if (filled.maxConnectionsPerServer === undefined) {
      filled.maxConnectionsPerServer = d.maxConnectionsPerServer;
    }

    // Tunables: never null, materialized whether or not the caller sent them.
    if (filled.timeouts === undefined || filled.timeouts === null) {
      filled.timeouts = { ...d.timeouts };
    }
    if (filled.retries === undefined || filled.retries === null) {
      filled.retries = { ...d.retries };
    }

    // Toggle top-level defaults
    if (filled.stickySessions === undefined) filled.stickySessions = d.stickySessions;
    if (filled.healthCheck === undefined) filled.healthCheck = d.healthCheck;
    if (filled.drain === undefined) filled.drain = d.drain;

    // Toggle inner sub-defaults (applied when the toggle is non-null)
    if (filled.stickySessions !== null) {
      const ss = { ...filled.stickySessions };
      const ssd = d.stickySessionsInner;
      if (ss.expire === undefined) ss.expire = ssd.expire;
      if (ss.tableSize === undefined) ss.tableSize = ssd.tableSize;
      filled.stickySessions = ss;
    }

    if (filled.healthCheck !== null) {
      const hc = { ...filled.healthCheck };
      const hcd = d.healthCheckInner;
      if (hc.interval === undefined) hc.interval = hcd.interval;
      if (hc.timeout === undefined) hc.timeout = hcd.timeout;
      if (hc.rise === undefined) hc.rise = hcd.rise;
      if (hc.fall === undefined) hc.fall = hcd.fall;
      if (hc.probe === undefined) hc.probe = hcd.probe;
      filled.healthCheck = hc;
    }

    {
      const t = { ...filled.timeouts };
      const td = d.timeouts;
      if (t.connect === undefined) t.connect = td.connect;
      if (t.server === undefined) t.server = td.server;
      if (t.tunnel === undefined) t.tunnel = td.tunnel;
      filled.timeouts = t;
    }

    {
      const r = { ...filled.retries };
      const rd = d.retries;
      if (r.count === undefined) r.count = rd.count;
      if (r.redispatch === undefined) r.redispatch = rd.redispatch;
      filled.retries = r;
    }

    if (filled.drain !== null) {
      const dr = { ...filled.drain };
      if (dr.timeout === undefined) dr.timeout = d.drainInner.timeout;
      if (dr.waitForConnections === undefined) dr.waitForConnections = d.drainInner.waitForConnections;
      filled.drain = dr;
    }

    return /** @type {HAProxyTcpEntry} */ (filled);
  }

  // ── Sparse serialization ────────────────────────────────────────────

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `fillDefaults`.
   *
   * @returns {HAProxyTcpWire}
   */
  serialize() {
    const d = HAProxyTcpLoadBalancer.DEFAULTS;
    const out = /** @type {HAProxyTcpWire} */ ({
      provider: this._field('provider'),
      mode: this._field('mode'),
    });

    // Top-level scalars
    if (!deepEqual(this.customDomains, d.customDomains)) out.customDomains = this.customDomains;
    if (!deepEqual(this.balancing, d.balancing)) out.balancing = /** @type {TcpBalancing} */ (this.balancing);
    if (!deepEqual(this.maxConnectionsPerServer, d.maxConnectionsPerServer)) {
      out.maxConnectionsPerServer = this.maxConnectionsPerServer;
    }

    // Toggles: omit if null. Non-null, emit with sub-fields stripped.
    if (!deepEqual(this.stickySessions, d.stickySessions)) {
      const ss = /** @type {TcpStickySessions} */ (this.stickySessions);
      const ssd = d.stickySessionsInner;
      const sss = /** @type {Partial<TcpStickySessions>} */ ({});
      if (!deepEqual(ss.expire, ssd.expire)) sss.expire = ss.expire;
      if (!deepEqual(ss.tableSize, ssd.tableSize)) sss.tableSize = ss.tableSize;
      out.stickySessions = sss;
    }

    if (!deepEqual(this.healthCheck, d.healthCheck)) {
      const hc = /** @type {TcpHealthCheck} */ (this.healthCheck);
      const hcd = d.healthCheckInner;
      const hcs = /** @type {Partial<TcpHealthCheck>} */ ({});
      if (!deepEqual(hc.interval, hcd.interval)) hcs.interval = hc.interval;
      if (!deepEqual(hc.timeout, hcd.timeout)) hcs.timeout = hc.timeout;
      if (!deepEqual(hc.rise, hcd.rise)) hcs.rise = hc.rise;
      if (!deepEqual(hc.fall, hcd.fall)) hcs.fall = hc.fall;
      if (!deepEqual(hc.probe, hcd.probe)) hcs.probe = hc.probe;
      out.healthCheck = hcs;
    }

    // Tunables: emit only the sub-fields that differ, and omit the block
    // entirely when nothing does.
    if (!deepEqual(this.timeouts, d.timeouts)) {
      const t = /** @type {TcpTimeouts} */ (this.timeouts);
      const td = d.timeouts;
      const ts = /** @type {Partial<TcpTimeouts>} */ ({});
      if (!deepEqual(t.connect, td.connect)) ts.connect = t.connect;
      if (!deepEqual(t.server, td.server)) ts.server = t.server;
      if (!deepEqual(t.tunnel, td.tunnel)) ts.tunnel = t.tunnel;
      out.timeouts = ts;
    }

    if (!deepEqual(this.retries, d.retries)) {
      const r = /** @type {TcpRetries} */ (this.retries);
      const rd = d.retries;
      const rs = /** @type {Partial<TcpRetries>} */ ({});
      if (!deepEqual(r.count, rd.count)) rs.count = r.count;
      if (!deepEqual(r.redispatch, rd.redispatch)) rs.redispatch = r.redispatch;
      out.retries = rs;
    }

    if (!deepEqual(this.drain, d.drain)) {
      const dr = /** @type {LbDrain} */ (this.drain);
      const drs = /** @type {Partial<LbDrain>} */ ({});
      if (!deepEqual(dr.timeout, d.drainInner.timeout)) drs.timeout = dr.timeout;
      if (!deepEqual(dr.waitForConnections, d.drainInner.waitForConnections)) {
        drs.waitForConnections = dr.waitForConnections;
      }
      out.drain = drs;
    }

    return out;
  }
}

LoadBalancerProvider.registerVariant('haproxy', 'tcp', HAProxyTcpLoadBalancer);

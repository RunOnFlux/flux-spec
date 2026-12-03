import { LoadBalancerProvider } from './LoadBalancerProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';

/** @typedef {import('./LoadBalancerProvider.js').LbDrain} LbDrain */

/** @typedef {'roundrobin'|'leastconn'|'source'|'uri'|'random'} HttpBalancing */

/** @typedef {'httpsRedirect'|'httpPassthrough'|'httpsOnly'|'httpOnly'} HttpScheme */

/**
 * Cookie-based session affinity.
 * @typedef {Object} HttpStickySessions
 * @property {string} cookieName
 * @property {string} maxIdle - a duration, e.g. "30m"
 * @property {string} maxLife - a duration, e.g. "8h"
 */

/**
 * An HTTP probe of each backend.
 * @typedef {Object} HttpHealthCheck
 * @property {string} path
 * @property {'GET'|'HEAD'|'OPTIONS'} method
 * @property {string} expectedStatus - a status or a range, e.g. "200-399"
 * @property {string|null} expectString - text the body must contain; null for no body check
 * @property {string} interval - a duration, e.g. "5s"
 * @property {string} timeout - a duration
 * @property {number} rise - consecutive passes that mark a backend up
 * @property {number} fall - consecutive failures that mark a backend down
 */

/**
 * Durations, e.g. "5s".
 * @typedef {{connect: string, server: string, httpRequest: string, tunnel: string}} HttpTimeouts
 */

/**
 * @typedef {'conn-failure'|'empty-response'|'junk-response'|'response-timeout'|'0rtt-rejected'
 *   |'500'|'502'|'503'|'504'} HttpRetryOn
 */

/** @typedef {{count: number, retryOn: HttpRetryOn[], redispatch: boolean}} HttpRetries */

/**
 * How the app is told a rotated managed certificate is in place.
 * @typedef {{action: 'restart'|'signal', signal?: 'SIGHUP'|'SIGUSR1'|'SIGUSR2'}} BackendTlsReload
 */

/**
 * TLS from the proxy to the backend.
 * @typedef {Object} BackendTls
 * @property {'none'|'required'} verify
 * @property {BackendTlsReload|null} reload - null when the app watches the certificate itself, and always under verify none
 */

/**
 * A haproxy http entry's canonical form.
 * @typedef {Object} HAProxyHttpEntry
 * @property {'haproxy'} provider
 * @property {'http'} mode
 * @property {string[]|null} customDomains
 * @property {boolean} managedCertificates
 * @property {HttpScheme} scheme
 * @property {HttpBalancing} balancing
 * @property {number} maxConnectionsPerServer - concurrent requests per backend
 * @property {HttpTimeouts} timeouts
 * @property {HttpRetries} retries
 * @property {HttpStickySessions|null} stickySessions - null when off
 * @property {HttpHealthCheck|null} healthCheck - null when off
 * @property {BackendTls|null} backendTls - null when off
 * @property {LbDrain|null} drain - null when off
 */

/**
 * A haproxy http entry's sparse form: an absent field takes its default, and a
 * toggle present as an object is on with its absent sub-fields at theirs.
 * @typedef {Object} HAProxyHttpWire
 * @property {'haproxy'} provider
 * @property {'http'} mode
 * @property {string[]|null} [customDomains]
 * @property {boolean} [managedCertificates]
 * @property {HttpScheme} [scheme]
 * @property {HttpBalancing} [balancing]
 * @property {number} [maxConnectionsPerServer] - 0 reads as absent
 * @property {Partial<HttpTimeouts>|null} [timeouts] - null reads as absent
 * @property {Partial<HttpRetries>|null} [retries] - null reads as absent
 * @property {Partial<HttpStickySessions>|null} [stickySessions]
 * @property {Partial<HttpHealthCheck>|null} [healthCheck]
 * @property {Partial<BackendTls>|null} [backendTls]
 * @property {Partial<LbDrain>|null} [drain]
 */

/**
 * HAProxy HTTP-mode load balancer.
 *
 * Implements the (haproxy, http) variant: HTTP routing with cookie-based
 * sticky sessions, HTTP probe health checks, status-code retries,
 * and optional backend TLS termination + re-encryption (FLUX_TLS_CERT
 * injection requires the spec to be encrypted with Arcane).
 *
 * Schema branch: `$defs/haproxyHttp` in v9/{submission,canonical}.schema.js.
 */
export class HAProxyHttpLoadBalancer extends LoadBalancerProvider {
  /**
   * Default values for the haproxy-http entry. Single source of truth —
   * both `fillDefaults` and `serialize` consume this. Deeply frozen,
   * allocated once at module load.
   *
   * Top-level fields keyed by name. Toggle sub-field defaults (applied
   * only when the parent toggle is non-null) use an `*Inner` key carrying
   * a nested object.
   *
   * Tunable fields (timeouts, retries, maxConnectionsPerServer, balancing,
   * scheme, managedCertificates) are always materialized to real haproxy-
   * equivalent defaults. Toggle fields (stickySessions, healthCheck,
   * backendTls, drain) stay nullable — null means feature off, populated
   * means feature on.
   *
   * @type {Readonly<Omit<HAProxyHttpEntry, 'provider'|'mode'> & {
   *   stickySessionsInner: HttpStickySessions,
   *   healthCheckInner: HttpHealthCheck,
   *   backendTlsInner: {verify: 'none'|'required', reload: BackendTlsReload},
   *   drainInner: LbDrain,
   * }>}
   */
  static DEFAULTS = deepFreeze({
    customDomains: null,
    managedCertificates: false,
    scheme: 'httpsRedirect',
    balancing: 'roundrobin',
    maxConnectionsPerServer: 2000,
    timeouts: {
      connect: '5s',
      server: '60s',
      httpRequest: '10s',
      tunnel: '3600s',
    },
    retries: {
      count: 3,
      retryOn: ['conn-failure'],
      redispatch: true,
    },
    stickySessions: null,
    stickySessionsInner: {
      cookieName: 'SRVID',
      maxIdle: '30m',
      maxLife: '8h',
    },
    healthCheck: null,
    healthCheckInner: {
      method: 'GET',
      expectedStatus: '200-399',
      // No body assertion unless asked for. haproxy checks the status line and the body
      // independently, so this narrows a check rather than replacing expectedStatus.
      expectString: null,
      interval: '5s',
      timeout: '3s',
      rise: 2,
      fall: 3,
      path: '/',
    },
    backendTls: null,
    backendTlsInner: {
      verify: 'required',
      // How the app is told a rotated managed cert is in place (verify:required
      // only). SIGHUP is the reload convention for nginx/apache/haproxy. An
      // explicit null means self-watch (the app watches the cert file itself).
      reload: { action: 'signal', signal: 'SIGHUP' },
    },
    drain: null,
    drainInner: {
      timeout: 120,
      waitForConnections: true,
    },
  });

  // ── HTTP-specific field getters ──────────────────────────────────────
  // Shared getters (customDomains, balancing, stickySessions, healthCheck,
  // timeouts, retries, maxConnectionsPerServer, getRoutedDomains) are
  // inherited from LoadBalancerProvider.

  /** @returns {boolean} */
  get managedCertificates() { return this._field('managedCertificates'); }

  /** @returns {HttpScheme} */
  get scheme() { return this._field('scheme'); }

  /** @returns {BackendTls|null} null when off */
  get backendTls() { return this._field('backendTls'); }

  // ── Defaults ─────────────────────────────────────────────────────────

  /**
   * Fill defaults for a sparse haproxyHttp entry. Mutable defaults
   * (objects, arrays) are cloned so the returned entry never holds a
   * reference into frozen DEFAULTS.
   *
   * @param {HAProxyHttpWire} entry
   * @returns {HAProxyHttpEntry}
   */
  static fillDefaults(entry) {
    const d = HAProxyHttpLoadBalancer.DEFAULTS;
    const filled = { ...entry };

    // Top-level scalars
    if (filled.customDomains === undefined) filled.customDomains = d.customDomains;
    if (filled.managedCertificates === undefined) filled.managedCertificates = d.managedCertificates;
    if (filled.scheme === undefined) filled.scheme = d.scheme;
    if (filled.balancing === undefined) filled.balancing = d.balancing;
    // maxConnectionsPerServer: 0 is treated as "unset" — legacy submission
    // shape uses 0 as a sentinel, normalize to the canonical default.
    if (filled.maxConnectionsPerServer === undefined || filled.maxConnectionsPerServer === 0) {
      filled.maxConnectionsPerServer = d.maxConnectionsPerServer;
    }

    // Tunable sub-objects: always populated. When the user provides a
    // partial object, fill in the missing sub-fields.
    if (filled.timeouts === undefined || filled.timeouts === null) {
      filled.timeouts = { ...d.timeouts };
    } else {
      const t = { ...filled.timeouts };
      if (t.connect === undefined) t.connect = d.timeouts.connect;
      if (t.server === undefined) t.server = d.timeouts.server;
      if (t.httpRequest === undefined) t.httpRequest = d.timeouts.httpRequest;
      if (t.tunnel === undefined) t.tunnel = d.timeouts.tunnel;
      filled.timeouts = t;
    }

    if (filled.retries === undefined || filled.retries === null) {
      filled.retries = { ...d.retries, retryOn: [...d.retries.retryOn] };
    } else {
      const r = { ...filled.retries };
      if (r.count === undefined) r.count = d.retries.count;
      if (r.retryOn === undefined) r.retryOn = [...d.retries.retryOn];
      if (r.redispatch === undefined) r.redispatch = d.retries.redispatch;
      filled.retries = r;
    }

    // Toggles: null means feature disabled. Only materialize inner defaults
    // when the user opted in by passing an object.
    if (filled.stickySessions === undefined) filled.stickySessions = d.stickySessions;
    if (filled.healthCheck === undefined) filled.healthCheck = d.healthCheck;
    if (filled.backendTls === undefined) filled.backendTls = d.backendTls;
    if (filled.drain === undefined) filled.drain = d.drain;

    if (filled.stickySessions !== null) {
      const ss = { ...filled.stickySessions };
      const ssd = d.stickySessionsInner;
      if (ss.cookieName === undefined) ss.cookieName = ssd.cookieName;
      if (ss.maxIdle === undefined) ss.maxIdle = ssd.maxIdle;
      if (ss.maxLife === undefined) ss.maxLife = ssd.maxLife;
      filled.stickySessions = ss;
    }

    if (filled.healthCheck !== null) {
      const hc = { ...filled.healthCheck };
      const hcd = d.healthCheckInner;
      if (hc.method === undefined) hc.method = hcd.method;
      if (hc.expectedStatus === undefined) hc.expectedStatus = hcd.expectedStatus;
      if (hc.expectString === undefined) hc.expectString = hcd.expectString;
      if (hc.interval === undefined) hc.interval = hcd.interval;
      if (hc.timeout === undefined) hc.timeout = hcd.timeout;
      if (hc.rise === undefined) hc.rise = hcd.rise;
      if (hc.fall === undefined) hc.fall = hcd.fall;
      if (hc.path === undefined) hc.path = hcd.path;
      filled.healthCheck = hc;
    }

    if (filled.backendTls !== null) {
      const bt = { ...filled.backendTls };
      if (bt.verify === undefined) bt.verify = d.backendTlsInner.verify;
      // Canonical carries every field, so reload always materializes — the
      // sparse form is where omission belongs. Under verify:required an absent
      // reload means SIGHUP and an explicit null means self-watch; under
      // verify:none there is no managed cert to rotate, so null is the only
      // value validateSemantics permits and the only one filled here.
      if (bt.reload === undefined) {
        bt.reload = bt.verify === 'required' ? { ...d.backendTlsInner.reload } : null;
      }
      filled.backendTls = bt;
    }

    if (filled.drain !== null) {
      const dr = { ...filled.drain };
      if (dr.timeout === undefined) dr.timeout = d.drainInner.timeout;
      if (dr.waitForConnections === undefined) dr.waitForConnections = d.drainInner.waitForConnections;
      filled.drain = dr;
    }

    return /** @type {HAProxyHttpEntry} */ (filled);
  }

  // ── Sparse serialization ────────────────────────────────────────────

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `fillDefaults`. Used for wire/storage representation.
   *
   * Discriminators (`provider`, `mode`) are always emitted since they
   * select this variant. Toggle sub-objects emit as empty objects `{}`
   * when the feature is enabled with all default sub-fields (that preserves
   * the "toggle on" intent vs `null` which means "toggle off").
   *
   * @returns {HAProxyHttpWire}
   */
  serialize() {
    const d = HAProxyHttpLoadBalancer.DEFAULTS;
    const out = /** @type {HAProxyHttpWire} */ ({
      provider: this._field('provider'),
      mode: this._field('mode'),
    });

    // Top-level scalars
    if (!deepEqual(this.customDomains, d.customDomains)) out.customDomains = this.customDomains;
    if (!deepEqual(this.managedCertificates, d.managedCertificates)) out.managedCertificates = this.managedCertificates;
    if (!deepEqual(this.scheme, d.scheme)) out.scheme = this.scheme;
    if (!deepEqual(this.balancing, d.balancing)) out.balancing = this.balancing;
    if (!deepEqual(this.maxConnectionsPerServer, d.maxConnectionsPerServer)) {
      out.maxConnectionsPerServer = this.maxConnectionsPerServer;
    }

    // Tunable sub-objects: omit entirely if all sub-fields match defaults;
    // otherwise emit with only the non-default sub-fields.
    const t = /** @type {HttpTimeouts} */ (this.timeouts);
    if (!deepEqual(t, d.timeouts)) {
      const ts = /** @type {Partial<HttpTimeouts>} */ ({});
      if (!deepEqual(t.connect, d.timeouts.connect)) ts.connect = t.connect;
      if (!deepEqual(t.server, d.timeouts.server)) ts.server = t.server;
      if (!deepEqual(t.httpRequest, d.timeouts.httpRequest)) ts.httpRequest = t.httpRequest;
      if (!deepEqual(t.tunnel, d.timeouts.tunnel)) ts.tunnel = t.tunnel;
      out.timeouts = ts;
    }

    const r = /** @type {HttpRetries} */ (this.retries);
    if (!deepEqual(r, d.retries)) {
      const rs = /** @type {Partial<HttpRetries>} */ ({});
      if (!deepEqual(r.count, d.retries.count)) rs.count = r.count;
      if (!deepEqual(r.retryOn, d.retries.retryOn)) rs.retryOn = r.retryOn;
      if (!deepEqual(r.redispatch, d.retries.redispatch)) rs.redispatch = r.redispatch;
      out.retries = rs;
    }

    // Toggles: omit if null (feature off). If non-null, emit — possibly as
    // an empty object if every inner field equals its default.
    if (!deepEqual(this.stickySessions, d.stickySessions)) {
      const ss = /** @type {HttpStickySessions} */ (this.stickySessions);
      const ssd = d.stickySessionsInner;
      const sss = /** @type {Partial<HttpStickySessions>} */ ({});
      if (!deepEqual(ss.cookieName, ssd.cookieName)) sss.cookieName = ss.cookieName;
      if (!deepEqual(ss.maxIdle, ssd.maxIdle)) sss.maxIdle = ss.maxIdle;
      if (!deepEqual(ss.maxLife, ssd.maxLife)) sss.maxLife = ss.maxLife;
      out.stickySessions = sss;
    }

    if (!deepEqual(this.healthCheck, d.healthCheck)) {
      const hc = /** @type {HttpHealthCheck} */ (this.healthCheck);
      const hcd = d.healthCheckInner;
      const hcs = /** @type {Partial<HttpHealthCheck>} */ ({});
      if (!deepEqual(hc.method, hcd.method)) hcs.method = hc.method;
      if (!deepEqual(hc.expectedStatus, hcd.expectedStatus)) hcs.expectedStatus = hc.expectedStatus;
      if (!deepEqual(hc.expectString, hcd.expectString)) hcs.expectString = hc.expectString;
      if (!deepEqual(hc.interval, hcd.interval)) hcs.interval = hc.interval;
      if (!deepEqual(hc.timeout, hcd.timeout)) hcs.timeout = hc.timeout;
      if (!deepEqual(hc.rise, hcd.rise)) hcs.rise = hc.rise;
      if (!deepEqual(hc.fall, hcd.fall)) hcs.fall = hc.fall;
      if (!deepEqual(hc.path, hcd.path)) hcs.path = hc.path;
      out.healthCheck = hcs;
    }

    if (!deepEqual(this.backendTls, d.backendTls)) {
      const bt = /** @type {BackendTls} */ (this.backendTls);
      const bts = /** @type {Partial<BackendTls>} */ ({});
      if (!deepEqual(bt.verify, d.backendTlsInner.verify)) bts.verify = bt.verify;
      // What reload would be re-derived as, so the sparse form omits it: SIGHUP
      // under verify:required, null under verify:none.
      const impliedReload = bt.verify === 'required' ? d.backendTlsInner.reload : null;
      if (bt.reload !== undefined && !deepEqual(bt.reload, impliedReload)) bts.reload = bt.reload;
      out.backendTls = bts;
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

LoadBalancerProvider.registerVariant('haproxy', 'http', HAProxyHttpLoadBalancer);

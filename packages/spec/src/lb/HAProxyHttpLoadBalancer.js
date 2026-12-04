import { LoadBalancerProvider } from './LoadBalancerProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { given } from '../given.js';

/** @import { LbDrain } from './types.js' */

/** @import { HttpBalancing } from './types.js' */

/** @import { HttpScheme } from './types.js' */

/** @import { HttpStickySessions } from './types.js' */

/** @import { HttpHealthCheck } from './types.js' */

/** @import { HttpTimeouts } from './types.js' */

/** @import { HttpRetryOn } from './types.js' */

/** @import { HttpRetries } from './types.js' */

/** @import { BackendTlsReload } from './types.js' */

/** @import { BackendTls } from './types.js' */

/** @import { HAProxyHttpEntry } from '../v9Types.js' */

/** @import { HAProxyHttpWire } from '../v9Types.js' */

/**
 * HAProxy HTTP-mode load balancer.
 *
 * Implements the (haproxy, http) variant: HTTP routing with cookie-based
 * sticky sessions, HTTP probe health checks, status-code retries,
 * and optional backend TLS termination + re-encryption (FLUX_TLS_CERT
 * injection requires the spec to be encrypted with Arcane).
 *
 * Schema branch: `$defs/haproxyHttp` in v9/{submission,canonical}.schema.js.
 * @extends {LoadBalancerProvider<import('../v9Types.js').HAProxyHttpEntry>}
 */
export class HAProxyHttpLoadBalancer extends LoadBalancerProvider {
  /**
   * Default values for the haproxy-http entry. Single source of truth —
   * both `withDefaults` and `serialize` consume this. Deeply frozen,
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

  // ── Field getters, typed for the http entry ─────────────────────────

  /**
   * @returns {string[]|null} frozen; null when the entry routes no custom domain
   * @override
   */
  get customDomains() { return this._field('customDomains'); }

  /**
   * @returns {HttpBalancing}
   * @override
   */
  get balancing() { return this._field('balancing'); }

  /**
   * @returns {HttpStickySessions|null} null when off
   * @override
   */
  get stickySessions() { return this._field('stickySessions'); }

  /**
   * @returns {HttpHealthCheck|null} null when off
   * @override
   */
  get healthCheck() { return this._field('healthCheck'); }

  /**
   * @returns {HttpTimeouts}
   * @override
   */
  get timeouts() { return this._field('timeouts'); }

  /**
   * @returns {HttpRetries}
   * @override
   */
  get retries() { return this._field('retries'); }

  /**
   * @returns {number} concurrent requests per backend
   * @override
   */
  get maxConnectionsPerServer() { return this._field('maxConnectionsPerServer'); }

  /**
   * @returns {LbDrain|null} null when off
   * @override
   */
  get drain() { return this._field('drain'); }

  /** @returns {boolean} */
  get managedCertificates() { return this._field('managedCertificates'); }

  /** @returns {HttpScheme} */
  get scheme() { return this._field('scheme'); }

  /** @returns {BackendTls|null} null when off */
  get backendTls() { return this._field('backendTls'); }

  // ── Defaults ─────────────────────────────────────────────────────────

  /**
   * An haproxy http entry with each absent field at its default. A tunable
   * stated as null takes its defaults; a toggle stated as null stays off, and
   * one stated on takes its own defaults for the fields it leaves out.
   * `maxConnectionsPerServer` 0 is unset.
   *
   * @param {HAProxyHttpWire} wire
   * @returns {HAProxyHttpEntry}
   */
  static withDefaults(wire) {
    const d = HAProxyHttpLoadBalancer.DEFAULTS;
    const timeouts = wire.timeouts ?? {};
    const retries = wire.retries ?? {};
    const stickySessions = given(wire.stickySessions, d.stickySessions);
    const healthCheck = given(wire.healthCheck, d.healthCheck);
    const backendTls = given(wire.backendTls, d.backendTls);
    const drain = given(wire.drain, d.drain);
    return {
      ...wire,
      customDomains: given(wire.customDomains, d.customDomains),
      managedCertificates: given(wire.managedCertificates, d.managedCertificates),
      scheme: given(wire.scheme, d.scheme),
      balancing: given(wire.balancing, d.balancing),
      maxConnectionsPerServer: wire.maxConnectionsPerServer === undefined || wire.maxConnectionsPerServer === 0
        ? d.maxConnectionsPerServer : wire.maxConnectionsPerServer,
      timeouts: {
        ...timeouts,
        connect: given(timeouts.connect, d.timeouts.connect),
        server: given(timeouts.server, d.timeouts.server),
        httpRequest: given(timeouts.httpRequest, d.timeouts.httpRequest),
        tunnel: given(timeouts.tunnel, d.timeouts.tunnel),
      },
      retries: {
        ...retries,
        count: given(retries.count, d.retries.count),
        retryOn: given(retries.retryOn, [...d.retries.retryOn]),
        redispatch: given(retries.redispatch, d.retries.redispatch),
      },
      stickySessions: stickySessions === null ? null : {
        ...stickySessions,
        cookieName: given(stickySessions.cookieName, d.stickySessionsInner.cookieName),
        maxIdle: given(stickySessions.maxIdle, d.stickySessionsInner.maxIdle),
        maxLife: given(stickySessions.maxLife, d.stickySessionsInner.maxLife),
      },
      healthCheck: healthCheck === null ? null : {
        ...healthCheck,
        method: given(healthCheck.method, d.healthCheckInner.method),
        expectedStatus: given(healthCheck.expectedStatus, d.healthCheckInner.expectedStatus),
        expectString: given(healthCheck.expectString, d.healthCheckInner.expectString),
        interval: given(healthCheck.interval, d.healthCheckInner.interval),
        timeout: given(healthCheck.timeout, d.healthCheckInner.timeout),
        rise: given(healthCheck.rise, d.healthCheckInner.rise),
        fall: given(healthCheck.fall, d.healthCheckInner.fall),
        path: given(healthCheck.path, d.healthCheckInner.path),
      },
      // Under verify:required an absent reload is the managed signal and an
      // explicit null self-watch; under verify:none there is no managed cert to
      // rotate, and null is the only reload.
      backendTls: backendTls === null ? null
        : backendTls.verify === 'none' ? { ...backendTls, verify: 'none', reload: null }
        : { ...backendTls, verify: 'required', reload: given(backendTls.reload, { ...d.backendTlsInner.reload }) },
      drain: drain === null ? null : {
        ...drain,
        timeout: given(drain.timeout, d.drainInner.timeout),
        waitForConnections: given(drain.waitForConnections, d.drainInner.waitForConnections),
      },
    };
  }

  // ── Sparse serialization ────────────────────────────────────────────

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `withDefaults`. Used for wire/storage representation.
   *
   * Discriminators (`provider`, `mode`) are always emitted since they
   * select this variant. Toggle sub-objects emit as empty objects `{}`
   * when the feature is enabled with all default sub-fields (that preserves
   * the "toggle on" intent vs `null` which means "toggle off").
   *
   * @returns {HAProxyHttpWire}
   * @override
   */
  serialize() {
    const d = HAProxyHttpLoadBalancer.DEFAULTS;
    /** @type {HAProxyHttpWire} */
    const out = {
      provider: this._field('provider'),
      mode: this._field('mode'),
    };

    // Top-level scalars
    if (!deepEqual(this.customDomains, d.customDomains)) out.customDomains = this.customDomains;
    if (!deepEqual(this.managedCertificates, d.managedCertificates)) out.managedCertificates = this.managedCertificates;
    if (!deepEqual(this.scheme, d.scheme)) out.scheme = this.scheme;
    const { balancing, maxConnectionsPerServer } = this;
    if (balancing !== undefined && !deepEqual(balancing, d.balancing)) out.balancing = balancing;
    if (maxConnectionsPerServer !== undefined && !deepEqual(maxConnectionsPerServer, d.maxConnectionsPerServer)) {
      out.maxConnectionsPerServer = maxConnectionsPerServer;
    }

    // Tunable sub-objects: omit entirely if all sub-fields match defaults;
    // otherwise emit with only the non-default sub-fields.
    const t = this.timeouts;
    if (!deepEqual(t, d.timeouts)) {
      /** @type {Partial<HttpTimeouts>} */
      const ts = {};
      if (!deepEqual(t.connect, d.timeouts.connect)) ts.connect = t.connect;
      if (!deepEqual(t.server, d.timeouts.server)) ts.server = t.server;
      if (!deepEqual(t.httpRequest, d.timeouts.httpRequest)) ts.httpRequest = t.httpRequest;
      if (!deepEqual(t.tunnel, d.timeouts.tunnel)) ts.tunnel = t.tunnel;
      out.timeouts = ts;
    }

    const r = this.retries;
    if (!deepEqual(r, d.retries)) {
      /** @type {Partial<HttpRetries>} */
      const rs = {};
      if (!deepEqual(r.count, d.retries.count)) rs.count = r.count;
      if (!deepEqual(r.retryOn, d.retries.retryOn)) rs.retryOn = r.retryOn;
      if (!deepEqual(r.redispatch, d.retries.redispatch)) rs.redispatch = r.redispatch;
      out.retries = rs;
    }

    // Toggles: omit if null (feature off). If non-null, emit — possibly as
    // an empty object if every inner field equals its default.
    const ss = this.stickySessions;
    if (ss !== null && !deepEqual(ss, d.stickySessions)) {
      const ssd = d.stickySessionsInner;
      /** @type {Partial<HttpStickySessions>} */
      const sss = {};
      if (!deepEqual(ss.cookieName, ssd.cookieName)) sss.cookieName = ss.cookieName;
      if (!deepEqual(ss.maxIdle, ssd.maxIdle)) sss.maxIdle = ss.maxIdle;
      if (!deepEqual(ss.maxLife, ssd.maxLife)) sss.maxLife = ss.maxLife;
      out.stickySessions = sss;
    }

    const hc = this.healthCheck;
    if (hc !== null && !deepEqual(hc, d.healthCheck)) {
      const hcd = d.healthCheckInner;
      /** @type {Partial<HttpHealthCheck>} */
      const hcs = {};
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

    const bt = this.backendTls;
    if (bt !== null && !deepEqual(bt, d.backendTls)) {
      // verify is omitted at its default (required), and reload where it is what
      // withDefaults would give: the managed signal under required, null under none.
      out.backendTls = bt.verify === 'none'
        ? { verify: 'none' }
        : (deepEqual(bt.reload, d.backendTlsInner.reload) ? {} : { reload: bt.reload });
    }

    const dr = this.drain;
    if (dr !== null && !deepEqual(dr, d.drain)) {
      /** @type {Partial<LbDrain>} */
      const drs = {};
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

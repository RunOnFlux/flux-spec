// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/** @import { HAProxyHttpEntry, LoadBalancingEntryWire } from '../v9Types.js' */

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
 * How the app is told a rotated managed certificate is in place.
 * @typedef {{action: 'restart'|'signal', signal?: 'SIGHUP'|'SIGUSR1'|'SIGUSR2'}} BackendTlsReload
 */

/**
 * TLS from the proxy to the backend: under verify none no reload; under verify
 * required how the app is told a rotated certificate is in place, or null when it
 * watches the certificate itself.
 * @typedef {NonNullable<HAProxyHttpEntry['backendTls']>} BackendTls
 */

/**
 * Source-address affinity.
 * @typedef {Object} TcpStickySessions
 * @property {string} expire - a duration, e.g. "30m"
 * @property {number} tableSize - entries the stick table holds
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

/**
 * How long a draining backend keeps its connections before it is stopped.
 * @typedef {Object} LbDrain
 * @property {number} timeout - seconds
 * @property {boolean} waitForConnections - whether the drain ends early once no connection is open
 */

/** @typedef {'roundrobin'|'leastconn'|'source'|'uri'|'random'} HttpBalancing */

/** @typedef {'httpsRedirect'|'httpPassthrough'|'httpsOnly'|'httpOnly'} HttpScheme */

/** @typedef {{count: number, retryOn: HttpRetryOn[], redispatch: boolean}} HttpRetries */

/** @typedef {{count: number, redispatch: boolean}} TcpRetries */

/** @typedef {'roundrobin'|'leastconn'|'source'|'random'} TcpBalancing */

/**
 * An application-level probe: bytes sent and a reply expected.
 * @typedef {{send: string, expect: string}} TcpProbe
 */

/**
 * @typedef {'conn-failure'|'empty-response'|'junk-response'|'response-timeout'|'0rtt-rejected'
 *   |'500'|'502'|'503'|'504'} HttpRetryOn
 */

/**
 * A route as a v1-v8 spec states one: an http route through haproxy, to the custom
 * domains it names, with the platform's managed certificate. It states nothing else.
 * @typedef {{provider: 'haproxy', mode: 'http', customDomains: string[]|null, managedCertificates: boolean}} LegacyRouteEntry
 */

/**
 * A load balancer a v9 component holds: one of the registered variants.
 * @typedef {import('./HAProxyHttpLoadBalancer.js').HAProxyHttpLoadBalancer
 *   | import('./HAProxyTcpLoadBalancer.js').HAProxyTcpLoadBalancer
 *   | import('./PowerDnsLoadBalancer.js').PowerDnsLoadBalancer} V9LoadBalancer
 */

/**
 * A registered variant: the class for one (provider, mode), built from that
 * variant's canonical entry.
 * @typedef {{new (entry: never): V9LoadBalancer}} VariantClass
 */

export {};

// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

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
 * A load-balancing entry's canonical form: every field of its variant present.
 * @typedef {import('./HAProxyHttpLoadBalancer.js').HAProxyHttpEntry
 *   | import('./HAProxyTcpLoadBalancer.js').HAProxyTcpEntry
 *   | import('./PowerDnsLoadBalancer.js').PowerDnsEntry} LoadBalancingEntryData
 */

/**
 * A load-balancing entry's sparse form: its provider and mode, and the fields
 * its variant fills when absent.
 * @typedef {import('./HAProxyHttpLoadBalancer.js').HAProxyHttpWire
 *   | import('./HAProxyTcpLoadBalancer.js').HAProxyTcpWire
 *   | import('./PowerDnsLoadBalancer.js').PowerDnsWire} LoadBalancingEntryWire
 */

/**
 * How long a draining backend keeps its connections before it is stopped.
 * @typedef {Object} LbDrain
 * @property {number} timeout - seconds
 * @property {boolean} waitForConnections - whether the drain ends early once no connection is open
 */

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
 * @typedef {{new (entry: never): V9LoadBalancer,
 *   fillDefaults(entry: LoadBalancingEntryWire): LoadBalancingEntryWire}} VariantClass
 */

export {};

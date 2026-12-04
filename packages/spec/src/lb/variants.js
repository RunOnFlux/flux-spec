import { HAProxyHttpLoadBalancer } from './HAProxyHttpLoadBalancer.js';
import { HAProxyTcpLoadBalancer } from './HAProxyTcpLoadBalancer.js';
import { PowerDnsLoadBalancer } from './PowerDnsLoadBalancer.js';

/** @import { LoadBalancingEntryWire, LoadBalancingEntryData } from '../v9Types.js' */

/**
 * A load-balancing entry with each absent field at its variant's default.
 *
 * @param {LoadBalancingEntryWire} entry
 * @returns {LoadBalancingEntryData}
 */
export function loadBalancingWithDefaults(entry) {
  if (entry.provider === 'powerdns') return PowerDnsLoadBalancer.withDefaults(entry);
  return entry.mode === 'http' ? HAProxyHttpLoadBalancer.withDefaults(entry) : HAProxyTcpLoadBalancer.withDefaults(entry);
}

/**
 * The load balancer a canonical entry describes.
 *
 * @param {LoadBalancingEntryData} entry
 * @returns {HAProxyHttpLoadBalancer|HAProxyTcpLoadBalancer|PowerDnsLoadBalancer}
 * @throws {Error} when the provider or mode is missing, or the pair names no load balancer
 */
export function loadBalancerFrom(entry) {
  if (!entry || !entry.provider) throw new Error('LoadBalancerProvider: missing provider field');
  if (!entry.mode) throw new Error('LoadBalancerProvider: missing mode field');
  const { provider, mode } = entry;
  if (entry.provider === 'powerdns' && entry.mode === 'dns') return new PowerDnsLoadBalancer(entry);
  if (entry.provider === 'haproxy' && entry.mode === 'http') return new HAProxyHttpLoadBalancer(entry);
  if (entry.provider === 'haproxy' && entry.mode === 'tcp') return new HAProxyTcpLoadBalancer(entry);
  throw new Error(`LoadBalancerProvider: unknown variant (provider="${provider}", mode="${mode}")`);
}

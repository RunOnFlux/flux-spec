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

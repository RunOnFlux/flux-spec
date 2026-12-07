import { LegacyHttpRoute, CODES } from '@runonflux/flux-spec';
import { AppComponentFlat } from './AppComponentFlat.js';
import { legacyPorts, listedPortPairs } from './legacyPorts.js';
import { customDomainsFromLegacy } from '../conversion/domains.js';
import { asPort } from '../validation/documentValidator.js';

/** @import { Port } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { AppComponentFlatV2Fields } from './types.js' */
/** @import { FlatContainerV2Fields } from './types.js' */
/** @import { LegacyPortPair } from './types.js' */

/**
 * The container of a v2 or v3 spec: its port lists, each port routed, with the
 * domain stated at its position.
 *
 * @extends {AppComponentFlat<AppComponentFlatV2Fields>}
 */
export class AppComponentFlatV2 extends AppComponentFlat {
  /**
   * @param {string} name - The app/component name
   * @param {FlatContainerV2Fields} fields - The v2 or v3 spec's fields
   * @returns {AppComponentFlatV2}
   */
  static fromFlatSpec(name, fields) {
    return new AppComponentFlatV2({
      ...AppComponentFlat.flatFields(name, fields),
      _ports: fields.ports || [],
      _containerPorts: fields.containerPorts || [],
      _domains: fields.domains || [],
    });
  }

  // Keyed by HOST port: a container port can receive many host ports, but a
  // host port binds once, so it is what identifies a binding.
  /**
   * @returns {Readonly<Record<string, Port>>} each host port on both protocols, frozen
   * @override
   */
  get ports() {
    return legacyPorts(this._field('_ports'), this._field('_containerPorts'));
  }

  /**
   * @returns {Readonly<Record<string, LegacyHttpRoute>>} one route per host port, keyed as `ports`
   * @override
   */
  get loadBalancing() {
    /** @type {Record<string, LegacyHttpRoute>} */
    const result = {};
    for (const { hostPort, route } of this.portPairs()) {
      // Every legacy port is routed to its platform FQDN; a non-empty domain adds
      // the owner's custom domain on top. v9 owners opt in per port instead.
      // Keyed to match `ports`, which v9 requires of a loadBalancing entry.
      result[`tcp_${hostPort}`] = new LegacyHttpRoute({
        provider: 'haproxy',
        mode: 'http',
        customDomains: customDomainsFromLegacy(route?.domain),
        managedCertificates: true,
      });
    }
    return result;
  }

  /** @returns {LegacyPortPair[]} */
  portPairs() {
    return listedPortPairs(this._field('_ports'), this._field('_containerPorts'), this._field('_domains'));
  }

  /**
   * The shared container restrictions, and one binding per host port.
   * @returns {ErrorEntryInput[]} error entries
   * @override
   */
  validateRestrictions() {
    const errors = super.validateRestrictions();
    // One host port, one binding: `ports` is keyed by host port, so a repeat
    // would resolve to one entry and silently drop the other binding, and the
    // network refuses it.
    const seenHostPorts = new Set();
    for (const port of this._field('_ports')) {
      const key = String(asPort(port));
      // consensus: flat-host-port-unique
      if (seenHostPorts.has(key)) {
        errors.push({
          path: ['ports'],
          code: CODES.DUPLICATE_VALUE,
          message: `Duplicate hostPort ${port}`,
          meta: { hostPort: asPort(port) },
          value: port,
        });
        break;
      }
      seenHostPorts.add(key);
    }
    return errors;
  }
}

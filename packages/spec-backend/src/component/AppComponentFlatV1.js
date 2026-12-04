import { AppComponentFlat } from './AppComponentFlat.js';
import { legacyPorts } from './legacyPorts.js';

/** @import { Port } from '@runonflux/flux-spec' */
/** @import { LegacyHttpRoute } from '@runonflux/flux-spec' */
/** @import { AppComponentFlatV1Fields } from './types.js' */
/** @import { FlatContainerV1Fields } from './types.js' */
/** @import { LegacyPortPair } from './types.js' */

/**
 * The container of a v1 spec: one port pair, published and not routed.
 *
 * @extends {AppComponentFlat<AppComponentFlatV1Fields>}
 */
export class AppComponentFlatV1 extends AppComponentFlat {
  /**
   * @param {string} name - The app/component name
   * @param {FlatContainerV1Fields} fields - The v1 spec's fields
   * @returns {AppComponentFlatV1}
   */
  static fromFlatSpec(name, fields) {
    return new AppComponentFlatV1({
      ...AppComponentFlat.flatFields(name, fields),
      _port: fields.port,
      _containerPort: fields.containerPort,
    });
  }

  /**
   * @returns {Readonly<Record<string, Port>>} the host port on both protocols, frozen
   * @override
   */
  get ports() {
    return legacyPorts([this._field('_port')], [this._field('_containerPort')]);
  }

  /**
   * @returns {Readonly<Record<string, LegacyHttpRoute>>} none: a v1 port is not routed
   * @override
   */
  get loadBalancing() { return {}; }

  /** @returns {LegacyPortPair[]} */
  portPairs() {
    return [{ hostPort: this._field('_port'), containerPort: this._field('_containerPort'), route: null }];
  }
}

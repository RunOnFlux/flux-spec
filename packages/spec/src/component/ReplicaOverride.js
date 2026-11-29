import { brandClass } from '../identity.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { DomainObject } from '../DomainObject.js';

/**
 * One named replica's override of its component: a sparse delta the schema
 * limits to `ports.<name>.hostPort` and `env.<key>`, merged over the component
 * to give that replica's effective view. Immutable. Sparse by nature, so its
 * canonical and wire forms are the same: the fields it overrides, no others.
 */
export class ReplicaOverride extends DomainObject {
  /**
   * @param {{ports?: Object<string, {hostPort: number}>, env?: Object<string, string>}} data
   * @returns {ReplicaOverride}
   */
  static from(data) {
    return new ReplicaOverride(data);
  }

  #ports;

  #env;

  constructor(data) {

    super();
    this.#ports = data.ports === undefined ? undefined : deepFreeze(structuredClone(data.ports));
    this.#env = data.env === undefined ? undefined : Object.freeze({ ...data.env });
  }

  /** @returns {Object<string, {hostPort: number}>|undefined} by port name, frozen; undefined when it overrides none */
  get ports() { return this.#ports; }

  /** @returns {Object<string, string>|undefined} frozen; undefined when it overrides none */
  get env() { return this.#env; }

  /**
   * The same overrides. They are data, so their canonical forms are compared as data.
   * @param {*} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof ReplicaOverride)) return false;
    return deepEqual(this.toCanonical(), other.toCanonical());
  }

  /** @returns {Object} the fields it overrides */
  toCanonical() {
    const out = {};
    if (this.#ports !== undefined) out.ports = structuredClone(this.#ports);
    if (this.#env !== undefined) out.env = { ...this.#env };
    return out;
  }

  /** @returns {Object} the fields it overrides */
  serialize() {
    return this.toCanonical();
  }
}

brandClass(ReplicaOverride, 'ReplicaOverride');

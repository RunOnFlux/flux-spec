import { brandClass } from '../identity.js';
import { assertCanonical } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';

/**
 * A component's dependency on a sibling: the condition the sibling must reach
 * before this component starts. Immutable; its one field is required, so its
 * two forms are the same.
 */
export class Dependency extends DomainObject {
  /**
   * @param {{condition: string}} data
   * @returns {Dependency}
   * @throws {TypeError} when the condition is missing
   */
  static from(data) {
    assertCanonical('Dependency', data, ['condition']);
    return new Dependency(data);
  }

  #condition;

  constructor(data) {

    super();
    this.#condition = data.condition;
  }

  /** @returns {'started'|'healthy'|'completed'} */
  get condition() { return this.#condition; }

  /**
   * @param {*} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof Dependency && this.condition === other.condition;
  }

  /** @returns {{condition: string}} */
  toCanonical() { return { condition: this.condition }; }

  /** @returns {{condition: string}} */
  serialize() { return this.toCanonical(); }
}

brandClass(Dependency, 'Dependency');

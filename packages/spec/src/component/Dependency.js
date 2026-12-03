import { brandClass } from '../identity.js';
import { assertCanonical } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';

/** @typedef {import('./types.js').DependencyCondition} DependencyCondition */

/**
 * A component's dependency on a sibling: the condition the sibling must reach
 * before this component starts. Immutable; its one field is required, so its
 * two forms are the same.
 */
export class Dependency extends DomainObject {
  /**
   * @param {{condition: DependencyCondition}} data
   * @returns {Dependency}
   * @throws {TypeError} when the condition is missing
   */
  static from(data) {
    assertCanonical('Dependency', data, ['condition']);
    return new Dependency(data);
  }

  /** @type {DependencyCondition} */
  #condition;

  /** @param {{condition: DependencyCondition}} data */
  constructor(data) {

    super();
    this.#condition = data.condition;
  }

  /** @returns {DependencyCondition} */
  get condition() { return this.#condition; }

  /**
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof Dependency && this.condition === other.condition;
  }

  /** @returns {{condition: DependencyCondition}} */
  toCanonical() { return { condition: this.condition }; }

  /** @returns {{condition: DependencyCondition}} */
  serialize() { return this.toCanonical(); }
}

brandClass(Dependency, 'Dependency');

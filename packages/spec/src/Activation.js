import { requireChain } from './Chain.js';
import { registerSuppliable } from './suppliableSchedules.js';

function assertNetworks(owner, byNetwork) {
  if (byNetwork === null || typeof byNetwork !== 'object' || Object.keys(byNetwork).length === 0) {
    throw new TypeError(`${owner}: needs an entry per network, keyed by fluxd chain name`);
  }
}

function entryFor(owner, byNetwork, chain) {
  requireChain(chain, owner);
  const network = chain.rulesNetwork;
  if (!Object.hasOwn(byNetwork, network)) {
    const follows = network === chain.name ? '' : ` (which follows "${network}")`;
    throw new Error(`${owner}: no entry for chain "${chain.name}"${follows}`);
  }
  return byNetwork[network];
}

/**
 * The height an app rule took effect at, on each network. A rule's activation is
 * part of the rule and lives beside it; the chain says only which network a
 * height belongs to. A named activation takes the height a test chain was
 * started with for that name (`Chain.withActivations`) in place of its entry.
 *
 * A network's entry is `null` while the rule is not scheduled there: it has no
 * height and is never in force. An activation given `notBefore` is never in
 * force before that one: an entry below it, or scheduled where it is not, is
 * refused, and so is a test chain started with such a height.
 */
export class Activation {
  #heights;

  #name;

  #notBefore;

  /**
   * @param {Object<string, ?number>} heights - fluxd chain name → activation height, null while unscheduled
   * @param {{name?: string, notBefore?: Activation}} [options] - `name`: the name a test chain sets this
   *   height by; `notBefore`: the activation this one is never in force before
   */
  constructor(heights, { name = null, notBefore = null } = {}) {
    if (name !== null && (typeof name !== 'string' || name === '')) {
      throw new TypeError(`Activation: name must be a non-empty string, got ${name}`);
    }
    if (notBefore !== null && !(notBefore instanceof Activation)) {
      throw new TypeError('Activation: notBefore must be an Activation');
    }
    assertNetworks('Activation', heights);
    for (const [network, height] of Object.entries(heights)) {
      if (height !== null && (!Number.isSafeInteger(height) || height < 0)) {
        throw new TypeError(`Activation: the height for "${network}" must be a non-negative integer or null, got ${height}`);
      }
      if (notBefore !== null && height !== null) {
        assertNotBelow(notBefore, network, height, notBefore.#heights[network]);
      }
    }
    this.#heights = Object.freeze({ ...heights });
    this.#name = name;
    this.#notBefore = notBefore;
    Object.freeze(this);
  }

  /** The name a test chain sets this height by, or null. */
  get name() { return this.#name; }

  /**
   * @param {import('./Chain.js').Chain} chain
   * @returns {?number} the height the rule takes effect at on that chain, null while it is not scheduled there
   * @throws {Error} for a chain with no entry, or one started with this below its `notBefore`
   */
  heightOn(chain) {
    requireChain(chain, 'Activation');
    const started = this.#name === null ? undefined : chain.activationHeightFor(this.#name);
    const height = started ?? entryFor('Activation', this.#heights, chain);
    if (height !== null && this.#notBefore !== null) {
      assertNotBelow(this.#notBefore, chain.name, height, this.#notBefore.heightOn(chain));
    }
    return height;
  }

  /**
   * @param {import('./Chain.js').Chain} chain
   * @param {number} height
   * @returns {boolean} whether the rule is in force at that height on that chain
   */
  isActive(chain, height) {
    if (!Number.isFinite(height)) throw new Error(`Activation.isActive: height must be a number, got ${typeof height} (${height})`);
    const from = this.heightOn(chain);
    return from !== null && height >= from;
  }
}

function assertNotBelow(predecessor, network, height, predecessorHeight) {
  const named = predecessor.name === null ? 'the activation it follows' : `"${predecessor.name}"`;
  if (predecessorHeight === null || predecessorHeight === undefined) {
    throw new Error(`Activation: scheduled at ${height} on "${network}", where ${named} is not scheduled`);
  }
  if (height < predecessorHeight) {
    throw new Error(`Activation: ${height} is below ${named} at ${predecessorHeight} on "${network}"`);
  }
}

/**
 * A value an app rule changed at heights, on each network: per network, the
 * values with the height each took effect from. Entries are given oldest first
 * and the first starts at 0, so every height has a value.
 *
 * A suppliable schedule takes its values for a network it does not define from
 * the chain (`Chain.withSchedules`), so a private network's deployment supplies
 * them; a network the schedule defines keeps the schedule's own.
 */
export class HeightSchedule {
  #schedules;

  #name;

  #validateValue;

  #otherwise;

  /**
   * @param {Object<string, Array<{from: number, value: *}>>} schedules - fluxd chain name → entries, oldest first
   * @param {object} [options]
   * @param {string} [options.name] - a suppliable schedule's name, as `Chain.withSchedules` keys it
   * @param {boolean} [options.suppliable] - a deployment may supply values for a network not defined here
   * @param {(value: *) => (string|null)} [options.validateValue] - what is wrong with a value, or null
   * @param {*} [options.otherwise] - a suppliable schedule's value on a network neither defined nor supplied
   */
  constructor(schedules, {
    name = null, suppliable = false, validateValue = () => null, otherwise,
  } = {}) {
    assertNetworks('HeightSchedule', schedules);
    if (suppliable && (typeof name !== 'string' || name === '')) {
      throw new TypeError('HeightSchedule: a suppliable schedule has a name');
    }
    this.#name = suppliable ? name : null;
    this.#validateValue = validateValue;
    this.#otherwise = otherwise;
    const frozen = {};
    for (const [network, entries] of Object.entries(schedules)) {
      frozen[network] = this.checkEntries(network, entries);
    }
    this.#schedules = Object.freeze(frozen);
    Object.freeze(this);
    if (suppliable) registerSuppliable(name, this);
  }

  /** @returns {string|null} the name a deployment supplies this schedule by, or null when it cannot */
  get name() { return this.#name; }

  /**
   * @param {string} network
   * @returns {boolean} whether this schedule defines its own values for that network
   */
  defines(network) {
    return Object.hasOwn(this.#schedules, network);
  }

  /**
   * The entries for a network, checked and frozen: oldest first, the first from
   * height 0, heights rising, each value one this schedule accepts.
   *
   * @param {string} network
   * @param {Array<{from: number, value: *}>} entries
   * @returns {ReadonlyArray<{from: number, value: *}>}
   * @throws {TypeError}
   */
  checkEntries(network, entries) {
    if (!Array.isArray(entries) || entries.length === 0 || entries[0]?.from !== 0) {
      throw new TypeError(`HeightSchedule: "${network}" needs entries, oldest first, the first from height 0`);
    }
    for (let i = 1; i < entries.length; i += 1) {
      if (!Number.isSafeInteger(entries[i].from) || entries[i].from <= entries[i - 1].from) {
        throw new TypeError(`HeightSchedule: "${network}" entries must rise in height`);
      }
    }
    for (const entry of entries) {
      const problem = this.#validateValue(entry.value);
      if (problem !== null) throw new TypeError(`HeightSchedule: "${network}" from ${entry.from}: ${problem}`);
    }
    return Object.freeze(entries.map((entry) => Object.freeze({ ...entry })));
  }

  /**
   * @param {import('./Chain.js').Chain} chain
   * @param {number} height
   * @returns {*} the value in force at that height on that chain
   */
  at(chain, height) {
    if (!Number.isFinite(height)) throw new Error(`HeightSchedule.at: height must be a number, got ${typeof height} (${height})`);
    requireChain(chain, 'HeightSchedule');
    let entries;
    if (this.#name !== null && !this.defines(chain.rulesNetwork)) {
      entries = chain.suppliedEntries(this.#name);
      if (entries === undefined) return this.#otherwise;
    } else {
      entries = entryFor('HeightSchedule', this.#schedules, chain);
    }
    let { value } = entries[0];
    for (const entry of entries) {
      if (height >= entry.from) ({ value } = entry);
    }
    return value;
  }
}

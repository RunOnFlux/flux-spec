import { requireChain } from './Chain.js';
import { registerSuppliable } from './suppliableSchedules.js';
import { present } from './present.js';

/**
 * @param {string} owner - the caller, for the message
 * @param {unknown} byNetwork
 */
function assertNetworks(owner, byNetwork) {
  if (byNetwork === null || typeof byNetwork !== 'object' || Object.keys(byNetwork).length === 0) {
    throw new TypeError(`${owner}: needs an entry per network, keyed by fluxd chain name`);
  }
}

/**
 * @template V
 * @param {string} owner - the caller, for the message
 * @param {Readonly<Record<string, V>>} byNetwork - fluxd chain name → entry
 * @param {import('./Chain.js').Chain} chain
 * @returns {V}
 * @throws {Error} for a chain whose rules network has no entry
 */
function entryFor(owner, byNetwork, chain) {
  requireChain(chain, owner);
  const network = chain.rulesNetwork;
  const entry = Object.hasOwn(byNetwork, network) ? byNetwork[network] : undefined;
  if (entry === undefined) {
    const follows = network === chain.name ? '' : ` (which follows "${network}")`;
    throw new Error(`${owner}: no entry for chain "${chain.name}"${follows}`);
  }
  return entry;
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
  /** @type {Readonly<Record<string, ?number>>} */
  #heights;

  /** @type {?string} */
  #name;

  /** @type {?Activation} */
  #notBefore;

  /**
   * @param {Record<string, ?number>} heights - fluxd chain name → activation height, null while unscheduled
   * @param {{name?: ?string, notBefore?: ?Activation}} [options] - `name`: the name a test chain sets this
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

  /** @returns {?string} the name a test chain sets this height by, or null */
  get name() { return this.#name; }

  /**
   * @param {import('./Chain.js').Chain|null|undefined} chain - refused when absent
   * @returns {?number} the height the rule takes effect at on that chain, null while it is not scheduled there
   * @throws {Error} for a chain with no entry, or one started with this below its `notBefore`
   */
  heightOn(chain) {
    const known = requireChain(chain, 'Activation');
    const started = this.#name === null ? undefined : known.activationHeightFor(this.#name);
    const height = started ?? entryFor('Activation', this.#heights, known);
    if (height !== null && this.#notBefore !== null) {
      assertNotBelow(this.#notBefore, known.name, height, this.#notBefore.heightOn(known));
    }
    return height;
  }

  /**
   * @param {import('./Chain.js').Chain|null|undefined} chain - refused when absent
   * @param {number} height
   * @returns {boolean} whether the rule is in force at that height on that chain
   */
  isActive(chain, height) {
    if (!Number.isFinite(height)) throw new Error(`Activation.isActive: height must be a number, got ${typeof height} (${height})`);
    const from = this.heightOn(chain);
    return from !== null && height >= from;
  }
}

/**
 * @param {Activation} predecessor - the activation `height` is never below
 * @param {string} network
 * @param {number} height
 * @param {?number | undefined} predecessorHeight - the predecessor's height on that network
 * @throws {Error} when the predecessor is not scheduled there, or is above `height`
 */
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
 *
 * @template T - the type of the scheduled value
 */
export class HeightSchedule {
  /** @type {Readonly<Record<string, ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<T>>>>>} */
  #schedules;

  /** @type {?{name: string, otherwise: T}} */
  #supplied;

  /** @type {(value: unknown) => (string|null)} */
  #validateValue;

  /**
   * @param {Record<string, Array<import('./types.js').ScheduleEntry<T>>>} schedules - fluxd chain name → entries, oldest first
   * @param {object} [options]
   * @param {?string} [options.name] - a suppliable schedule's name, as `Chain.withSchedules` keys it
   * @param {boolean} [options.suppliable] - a deployment may supply values for a network not defined here
   * @param {(value: unknown) => (string|null)} [options.validateValue] - what is wrong with a value, or null
   * @param {T} [options.otherwise] - a suppliable schedule's value on a network neither defined nor
   *   supplied; required for a suppliable schedule
   */
  constructor(schedules, {
    name = null, suppliable = false, validateValue = () => null, otherwise,
  } = {}) {
    assertNetworks('HeightSchedule', schedules);
    /** @type {?{name: string, otherwise: T}} */
    let supplied = null;
    if (suppliable) {
      if (typeof name !== 'string' || name === '') {
        throw new TypeError('HeightSchedule: a suppliable schedule has a name');
      }
      if (otherwise === undefined) {
        throw new TypeError('HeightSchedule: a suppliable schedule has an otherwise');
      }
      supplied = { name, otherwise };
    }
    this.#supplied = supplied;
    this.#validateValue = validateValue;
    /** @type {Record<string, ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<T>>>>} */
    const frozen = {};
    for (const [network, entries] of Object.entries(schedules)) {
      frozen[network] = this.checkEntries(network, entries);
    }
    this.#schedules = Object.freeze(frozen);
    Object.freeze(this);
    if (supplied !== null) registerSuppliable(supplied.name, this);
  }

  /** @returns {string|null} the name a deployment supplies this schedule by, or null when it cannot */
  get name() { return this.#supplied?.name ?? null; }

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
   * @param {Array<import('./types.js').ScheduleEntry<T>>} entries
   * @returns {ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<T>>>}
   * @throws {TypeError}
   */
  checkEntries(network, entries) {
    if (!Array.isArray(entries) || entries.length === 0 || entries[0]?.from !== 0) {
      throw new TypeError(`HeightSchedule: "${network}" needs entries, oldest first, the first from height 0`);
    }
    let previous = 0;
    for (const entry of entries.slice(1)) {
      if (!Number.isSafeInteger(entry.from) || entry.from <= previous) {
        throw new TypeError(`HeightSchedule: "${network}" entries must rise in height`);
      }
      previous = entry.from;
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
   * @returns {T} the value in force at that height on that chain; a suppliable schedule's
   *   `otherwise` on a network neither defined nor supplied
   */
  at(chain, height) {
    if (!Number.isFinite(height)) throw new Error(`HeightSchedule.at: height must be a number, got ${typeof height} (${height})`);
    requireChain(chain, 'HeightSchedule');
    let entries;
    const supplied = this.#supplied;
    if (supplied !== null && !this.defines(chain.rulesNetwork)) {
      entries = /** @type {ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<T>>> | undefined} */ (chain.suppliedEntries(supplied.name));
      if (entries === undefined) return supplied.otherwise;
    } else {
      entries = entryFor('HeightSchedule', this.#schedules, chain);
    }
    let { value } = present(entries[0], "a schedule's first entry");
    for (const entry of entries) {
      if (height >= entry.from) ({ value } = entry);
    }
    return value;
  }
}

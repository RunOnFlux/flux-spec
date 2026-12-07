import { brandClass } from './identity.js';
import { base64ToBytes } from './bytes.js';
import { isPrimeOrderKey } from './ed25519.js';
import { suppliableSchedule } from './suppliableSchedules.js';
/** @import { BlockTimeChange } from './types.js' */

/**
 * The purposes a network attestation key signs for. A node derives one
 * key per purpose, so a signature made for one cannot verify as another:
 * `default` signs a node's per-app transport key; `app` an encrypted app's
 * validation; `mesh` a mesh membership voucher; `cdn` content delivery.
 */
export const ATTESTATION_PURPOSE = Object.freeze({
  DEFAULT: 'default', APP: 'app', MESH: 'mesh', CDN: 'cdn',
});
/** @type {ReadonlySet<string>} */
const PURPOSES = new Set(Object.values(ATTESTATION_PURPOSE));

// The networks this module defines. Built only here, so a chain carrying one of
// these names carries this module's parameters and keys.
const BUILT_IN_NAMES = new Set(['main', 'labnet', 'harness']);
const BUILT_IN = Symbol('Chain.builtIn');

/**
 * A Flux chain's parameters, as fluxd defines them for that network: the block
 * time before the Proof of Node upgrade, the block time after it, and the height
 * it activated at (`chainparams.cpp`: `nPowTargetSpacing`, `nPonTargetSpacing`,
 * `UPGRADE_PON`). Named by fluxd's own chain name, the `chain` field of
 * `getblockchaininfo`, so a node compares the two directly.
 *
 * Every conversion between heights and time goes through a Chain. A height is a
 * position on one chain, and the same height is a different moment on another.
 *
 * Holds no app rule. A rule that switched on at a height owns that height per
 * network itself (`Activation`, `HeightSchedule`). A test chain follows another
 * network's rule heights (`rulesOf`), and only a test chain takes a height for
 * a named activation when its node starts (`withActivations`).
 */
export class Chain {
  /** @type {string} */
  #name;

  /**
   * The block time: proof of work from height 0, then proof of node from its activation.
   * @type {readonly [BlockTimeChange, BlockTimeChange]}
   */
  #blockTimes;

  /**
   * The network whose rule heights this chain follows, or null for its own.
   * @type {?string}
   */
  #rulesOf;

  /**
   * Activation name → the height this chain was started with for it.
   * @type {Readonly<Record<string, number>>}
   */
  #activationHeights;

  /**
   * Attestation purpose → the network's public key for it, base64.
   * @type {Readonly<Record<string, string>>}
   */
  #attestationKeys;

  /**
   * Suppliable schedule name → the entries this chain's deployment supplied.
   * @type {Readonly<Record<string, ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<unknown>>>>>}
   */
  #schedules = Object.freeze({});

  /**
   * @param {object} params
   * @param {string} params.name - fluxd's chain name
   * @param {number} params.powBlockSeconds - the block time from genesis
   * @param {number} params.ponBlockSeconds - the block time from the PoN activation
   * @param {number} params.ponActivationHeight
   * @param {?string} [params.rulesOf] - a test chain: the network whose rule heights it follows
   * @param {Readonly<Record<string, number>>} [params.activationHeights] - a test chain: activation name → height
   * @param {Readonly<Record<string, string>>} [params.attestationKeys] - attestation purpose → the network's
   *   Ed25519 public key for it, base64; each must be a prime-order key
   * @param {symbol} [builtIn] - the module's own token, which only a built-in network is constructed with
   */
  constructor({
    name, powBlockSeconds, ponBlockSeconds, ponActivationHeight, rulesOf = null, activationHeights = {},
    attestationKeys = {},
  }, builtIn = undefined) {
    if (typeof name !== 'string' || name === '') throw new TypeError('Chain: name must be a non-empty string');
    // consensus: built-in-chains-reserved
    if (BUILT_IN_NAMES.has(name) && builtIn !== BUILT_IN) {
      throw new TypeError(`Chain: "${name}" is a built-in chain; use Chain.named('${name}')`);
    }
    for (const [field, value] of /** @satisfies {Array<[string, number]>} */ ([['powBlockSeconds', powBlockSeconds], ['ponBlockSeconds', ponBlockSeconds]])) {
      if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`Chain: ${field} must be a positive integer, got ${value}`);
    }
    if (!Number.isSafeInteger(ponActivationHeight) || ponActivationHeight <= 0) {
      throw new TypeError(`Chain: ponActivationHeight must be a positive integer, got ${ponActivationHeight}`);
    }
    if (rulesOf !== null && (typeof rulesOf !== 'string' || rulesOf === '' || rulesOf === name)) {
      throw new TypeError(`Chain: rulesOf must name another network, got ${rulesOf}`);
    }
    for (const [activation, height] of Object.entries(activationHeights)) {
      if (rulesOf === null) throw new TypeError(`Chain: "${name}" follows its own rule heights, so it takes no height for "${activation}"`);
      if (!Number.isSafeInteger(height) || height < 0) {
        throw new TypeError(`Chain: the height for "${activation}" must be a non-negative integer, got ${height}`);
      }
    }
    this.#name = name;
    this.#rulesOf = rulesOf;
    for (const [purpose, key] of Object.entries(attestationKeys)) {
      if (!PURPOSES.has(purpose)) throw new TypeError(`Chain: "${purpose}" is not an attestation purpose`);
      let bytes;
      try { bytes = base64ToBytes(key); } catch { bytes = null; }
      if (typeof key !== 'string' || !isPrimeOrderKey(bytes)) {
        throw new TypeError(`Chain: the ${purpose} attestation key must be a base64 prime-order Ed25519 key`);
      }
    }
    this.#activationHeights = Object.freeze({ ...activationHeights });
    this.#attestationKeys = Object.freeze({ ...attestationKeys });
    this.#blockTimes = Object.freeze(/** @type {const} */ ([
      Object.freeze({ fromHeight: 0, seconds: powBlockSeconds }),
      Object.freeze({ fromHeight: ponActivationHeight, seconds: ponBlockSeconds }),
    ]));
    Object.freeze(this);
  }

  /** fluxd's name for this chain. */
  get name() { return this.#name; }

  /** The network whose entries a rule's heights are read from on this chain. */
  get rulesNetwork() { return this.#rulesOf ?? this.#name; }

  /**
   * The network's Ed25519 attestation public key for a purpose on this chain.
   *
   * @param {string} purpose - an ATTESTATION_PURPOSE value
   * @returns {Uint8Array} 32 bytes, a fresh copy
   * @throws {Error} for an unknown purpose, or one this chain holds no key for
   */
  attestationKey(purpose) {
    if (!PURPOSES.has(purpose)) throw new Error(`Chain.attestationKey: "${purpose}" is not an attestation purpose`);
    const key = Object.hasOwn(this.#attestationKeys, purpose) ? this.#attestationKeys[purpose] : undefined;
    if (key === undefined) {
      throw new Error(`Chain.attestationKey: chain "${this.#name}" holds no ${purpose} attestation key`);
    }
    return base64ToBytes(key);
  }

  /**
   * @param {import('./Activation.js').Activation} activation
   * @returns {number|undefined} the height this chain was started with for it, if any
   */
  activationHeightFor(activation) {
    const { name } = activation;
    return name !== null && Object.hasOwn(this.#activationHeights, name) ? this.#activationHeights[name] : undefined;
  }

  /**
   * This test chain with named activations at the given heights, every other
   * rule still at the heights of the network it follows.
   *
   * @param {Array<[import('./Activation.js').Activation, number]>} entries - [Activation, height] pairs
   * @returns {Chain}
   * @throws {TypeError} on a chain that follows its own rule heights, or an unnamed activation
   */
  withActivations(entries) {
    const activationHeights = { ...this.#activationHeights };
    for (const [activation, height] of entries) {
      if (typeof activation?.name !== 'string') throw new TypeError('Chain.withActivations: only a named Activation takes a height');
      activationHeights[activation.name] = height;
    }
    return this.#derive({ activationHeights, attestationKeys: this.#attestationKeys });
  }

  /**
   * This chain carrying attestation keys its deployment supplies: a private
   * network whose nodes derive keys this library does not hold. The
   * result `equals` this chain. A chain that holds keys of its own keeps them,
   * so no deployment can make a verifier on that network trust other keys.
   *
   * @param {Readonly<Record<string, string>>} attestationKeys - attestation purpose → Ed25519 public key, base64
   * @returns {Chain}
   * @throws {TypeError} on a chain that holds keys of its own, or a key the constructor refuses
   */
  withAttestationKeys(attestationKeys) {
    // consensus: own-attestation-keys-fixed
    if (Object.keys(this.#attestationKeys).length > 0) {
      throw new TypeError(`Chain.withAttestationKeys: chain "${this.#name}" holds its own attestation keys`);
    }
    return this.#derive({ activationHeights: this.#activationHeights, attestationKeys });
  }

  /**
   * This chain carrying values its deployment supplies for suppliable height
   * schedules (`HeightSchedule`) that do not define this chain's network. The
   * result `equals` this chain. A schedule that defines the network keeps its
   * own values, so no deployment can change what a defined network follows.
   *
   * @param {Record<string, Array<import('./types.js').ScheduleEntry<unknown>>>} schedules - schedule name → entries, oldest first
   * @returns {Chain}
   * @throws {TypeError} for a name that is not a suppliable schedule, a schedule that defines this
   *   network, one this chain already carries, or entries the schedule refuses
   */
  withSchedules(schedules) {
    if (schedules === null || typeof schedules !== 'object' || Array.isArray(schedules)) {
      throw new TypeError('Chain.withSchedules: schedules is an object of schedule name → entries');
    }
    const network = this.rulesNetwork;
    /** @type {Record<string, ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<unknown>>>>} */
    const supplied = { ...this.#schedules };
    for (const [name, entries] of Object.entries(schedules)) {
      const schedule = suppliableSchedule(name);
      if (schedule === undefined) throw new TypeError(`Chain.withSchedules: "${name}" is not a schedule a deployment can supply`);
      // consensus: defined-schedules-fixed
      if (schedule.defines(network)) {
        throw new TypeError(`Chain.withSchedules: "${name}" defines its own values for "${network}"`);
      }
      if (Object.hasOwn(supplied, name)) throw new TypeError(`Chain.withSchedules: chain "${this.#name}" already carries "${name}"`);
      supplied[name] = schedule.checkEntries(network, entries);
    }
    const next = this.#derive({ activationHeights: this.#activationHeights, attestationKeys: this.#attestationKeys });
    next.#schedules = Object.freeze(supplied);
    return next;
  }

  /**
   * @param {string} name - a suppliable schedule's name
   * @returns {ReadonlyArray<Readonly<import('./types.js').ScheduleEntry<unknown>>>|undefined} the entries this
   *   chain's deployment supplied
   */
  suppliedEntries(name) {
    return Object.hasOwn(this.#schedules, name) ? this.#schedules[name] : undefined;
  }

  /**
   * @param {{activationHeights: Readonly<Record<string, number>>, attestationKeys: Readonly<Record<string, string>>}} params
   * @returns {Chain} this chain with those heights and keys, carrying its supplied schedules
   */
  #derive({ activationHeights, attestationKeys }) {
    const next = new Chain({
      name: this.#name,
      powBlockSeconds: this.#blockTimes[0].seconds,
      ponBlockSeconds: this.#blockTimes[1].seconds,
      ponActivationHeight: this.#blockTimes[1].fromHeight,
      rulesOf: this.#rulesOf,
      activationHeights,
      attestationKeys,
    }, BUILT_IN);
    next.#schedules = this.#schedules;
    return next;
  }

  /** @returns {readonly [BlockTimeChange, BlockTimeChange]} proof of work's block time, then proof of node's */
  get blockTimes() { return this.#blockTimes; }

  /**
   * The chain a fluxd name denotes.
   *
   * @param {string} name
   * @returns {Chain}
   * @throws {Error} for a chain this library has no parameters for
   */
  static named(name) {
    const chain = CHAINS.get(name);
    if (!chain) throw new Error(`Chain: no parameters for chain "${name}" (known: ${[...CHAINS.keys()].join(', ')})`);
    return chain;
  }

  /**
   * Seconds per block at a height.
   * @param {number} height
   * @returns {number}
   */
  blockSecondsAt(height) {
    assertHeight('blockSecondsAt', 'height', height);
    let { seconds } = this.#blockTimes[0];
    for (const change of this.#blockTimes) {
      if (height >= change.fromHeight) ({ seconds } = change);
    }
    return seconds;
  }

  /**
   * Real seconds between two heights, summed across every block-time change in
   * between.
   *
   * @param {number} fromHeight
   * @param {number} toHeight - may be below fromHeight, giving a negative result
   * @returns {number}
   */
  secondsBetween(fromHeight, toHeight) {
    assertHeight('secondsBetween', 'fromHeight', fromHeight);
    assertHeight('secondsBetween', 'toHeight', toHeight);
    if (toHeight < fromHeight) return -this.secondsBetween(toHeight, fromHeight);

    let seconds = 0;
    let cursor = fromHeight;
    for (const [i, change] of this.#blockTimes.entries()) {
      if (cursor >= toHeight) break;
      const next = this.#blockTimes[i + 1];
      const segmentEnd = next ? Math.min(next.fromHeight, toHeight) : toHeight;
      if (segmentEnd > cursor) {
        seconds += (segmentEnd - cursor) * change.seconds;
        cursor = segmentEnd;
      }
    }
    return seconds;
  }

  /**
   * How many blocks a duration takes at the block time in force at a height.
   *
   * @param {number} seconds
   * @param {number} atHeight
   * @returns {number}
   */
  blocksFor(seconds, atHeight) {
    assertHeight('blocksFor', 'seconds', seconds);
    return seconds / this.blockSecondsAt(atHeight);
  }

  /**
   * The height reached a duration after a height, across every block-time
   * change on the way.
   *
   * @param {number} height
   * @param {number} seconds
   * @returns {number}
   */
  heightAfter(height, seconds) {
    assertHeight('heightAfter', 'height', height);
    assertHeight('heightAfter', 'seconds', seconds);
    let cursor = height;
    let remaining = seconds;
    for (const change of this.#blockTimes) {
      if (change.fromHeight > cursor) {
        const untilChange = (change.fromHeight - cursor) * this.blockSecondsAt(cursor);
        if (remaining <= untilChange) break;
        remaining -= untilChange;
        cursor = change.fromHeight;
      }
    }
    return cursor + remaining / this.blockSecondsAt(cursor);
  }

  /**
   * @param {Chain} other
   * @returns {boolean} the same chain, whichever copy of this package built it
   */
  equals(other) {
    return other instanceof Chain && other.name === this.#name;
  }
}
brandClass(Chain, 'Chain');

/**
 * @param {string} method - the caller, for the message
 * @param {string} field - the argument's name, for the message
 * @param {number} value
 * @throws {Error} when the value is not a finite number
 */
function assertHeight(method, field, value) {
  if (!Number.isFinite(value)) {
    throw new Error(`Chain.${method}: ${field} must be a number, got ${typeof value} (${value})`);
  }
}

/**
 * Asserts a value is a Chain. Every entry point that judges or converts a height
 * takes its chain explicitly: there is no default network.
 *
 * @param {unknown} chain
 * @param {string} where - the caller, for the message
 * @returns {Chain}
 */
export function requireChain(chain, where) {
  if (!(chain instanceof Chain)) {
    throw new TypeError(`${where}: a chain is required (Chain.named(<fluxd chain name>)), got ${chain === undefined ? 'none' : typeof chain}`);
  }
  return chain;
}

/** The network attestation public keys, per purpose. */
const NETWORK_ATTESTATION_KEYS = Object.freeze({
  default: 'fYkJ9M6NBKnQxnr8HD3FrYakKr8JM8BRo/wF4MA9/Ss=',
  app: 'ERXxzVN8fg4sCjhIPp37XRu1ealmD4TA6tU7A3o6tQM=',
  mesh: 'B15YMLgv8ozC3cWXPmNySiu0DuEjMVzX5qh3UYspfXE=',
});

Chain.MAIN = new Chain({
  // consensus: main-block-times
  name: 'main', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2020000,
  attestationKeys: NETWORK_ATTESTATION_KEYS,
}, BUILT_IN);
/**
 * The lab's chain. Its nodes derive keys of their own, which this
 * library does not carry: a lab node supplies them (`withAttestationKeys`).
 */
Chain.LABNET = new Chain({
  name: 'labnet', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2,
}, BUILT_IN);
/**
 * The integration harness's chain: mainnet's block times and rule heights, so
 * mainnet's history is judged as mainnet judges it, and a named activation at
 * whatever height a suite starts its nodes with.
 */
Chain.HARNESS = new Chain({
  name: 'harness', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2020000, rulesOf: 'main',
  // Keys derived from a public test seed.
  attestationKeys: {
    default: 'jSTlGDeXEhjvyuPgyKa8F37BwxiP4w2k6gbR2M3iKI0=',
    app: 'OflaGdLeD2AiUp0OA/riCDF7H6Rgw6cNted3LVtaXqk=',
    mesh: 'GfsZ2SxMPGa4Tbwgku9KzOuHT8qfQA3uF16D3tYvYtg=',
  },
}, BUILT_IN);

const CHAINS = new Map([Chain.MAIN, Chain.LABNET, Chain.HARNESS].map((chain) => [chain.name, chain]));

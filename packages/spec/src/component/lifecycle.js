import { brandClass } from '../identity.js';
import { deepFreeze } from '../deepFreeze.js';
import { assertCanonical, arraysEqual } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';
import { fromKeys } from '../typedObject.js';
import { given } from '../given.js';

/** @import { ShutdownData } from '../v9Types.js' */

/** @import { PreStopHookData } from '../v9Types.js' */

/**
 * How long a component has to exit after its stop signal before it is
 * killed. Immutable; every field required, so its two forms are the same.
 */
export class ShutdownSettings extends DomainObject {
  /**
   * @param {ShutdownData} data
   * @returns {ShutdownSettings}
   * @throws {TypeError} when the field is missing
   */
  static from(data) {
    assertCanonical('ShutdownSettings', data, ['gracefulTimeout']);
    return new ShutdownSettings(data);
  }

  /** @type {number} */
  #gracefulTimeout;

  /** @param {ShutdownData} data */
  constructor(data) {

    super();
    this.#gracefulTimeout = data.gracefulTimeout;
  }

  /** @returns {number} seconds */
  get gracefulTimeout() { return this.#gracefulTimeout; }

  /**
   * @param {ShutdownSettings} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof ShutdownSettings && this.gracefulTimeout === other.gracefulTimeout;
  }

  /** @returns {ShutdownData} */
  toCanonical() { return { gracefulTimeout: this.gracefulTimeout }; }

  /** @returns {ShutdownData} */
  serialize() { return this.toCanonical(); }
}

brandClass(ShutdownSettings, 'ShutdownSettings');

/**
 * A command run inside the container after its load balancer drains and
 * before its stop signal, with a time limit. Immutable; every field required,
 * so its two forms are the same.
 */
export class PreStopHook extends DomainObject {
  /**
   * @param {PreStopHookData} data
   * @returns {PreStopHook}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('PreStopHook', data, ['type', 'cmd', 'timeout']);
    return new PreStopHook(data);
  }

  /** @type {"exec"} */
  #type;

  /** @type {readonly string[]} */
  #cmd;

  /** @type {number} */
  #timeout;

  /** @param {PreStopHookData} data */
  constructor(data) {

    super();
    this.#type = data.type;
    this.#cmd = Object.freeze([...data.cmd]);
    this.#timeout = data.timeout;
  }

  /** @returns {'exec'} */
  get type() { return this.#type; }
  /** @returns {readonly string[]} the argv, frozen */
  get cmd() { return this.#cmd; }
  /** @returns {number} seconds */
  get timeout() { return this.#timeout; }

  /**
   * @param {PreStopHook} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof PreStopHook)) return false;
    return this.type === other.type && this.timeout === other.timeout && arraysEqual(this.cmd, other.cmd);
  }

  /** @returns {PreStopHookData} */
  toCanonical() { return { type: this.type, cmd: [...this.cmd], timeout: this.timeout }; }

  /** @returns {PreStopHookData} */
  serialize() { return this.toCanonical(); }
}

brandClass(PreStopHook, 'PreStopHook');

/** @import { ProbeTiming } from './types.js' */

/** @import { LivenessProbeData } from '../v9Types.js' */
/** @import { LivenessProbeWire } from '../v9Types.js' */

/** @type {readonly ProbeTiming[]} */
const PROBE_TIMINGS = Object.freeze(['interval', 'timeout', 'retries', 'startPeriod']);

/**
 * A command the container runtime runs on an interval to judge the container
 * healthy. Immutable. Owns its timing defaults, its equality and its two forms.
 */
export class LivenessProbe extends DomainObject {
  /**
   * Default values for a probe's timings. `withDefaults` applies them and `serialize` omits them.
   * @type {Readonly<Record<import('./types.js').ProbeTiming, number>>}
   */
  static DEFAULTS = deepFreeze({
    interval: 30,
    timeout: 5,
    retries: 3,
    startPeriod: 10,
  });

  /**
   * A probe with each absent timing at its default.
   * @param {LivenessProbeWire} wire - one probe as submitted
   * @returns {LivenessProbeData}
   */
  static withDefaults(wire) {
    const d = LivenessProbe.DEFAULTS;
    return {
      ...wire,
      interval: given(wire.interval, d.interval),
      timeout: given(wire.timeout, d.timeout),
      retries: given(wire.retries, d.retries),
      startPeriod: given(wire.startPeriod, d.startPeriod),
    };
  }

  /**
   * @param {LivenessProbeData} data
   * @returns {LivenessProbe}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('LivenessProbe', data, ['cmd', ...PROBE_TIMINGS]);
    return new LivenessProbe(data);
  }

  /** @type {readonly string[]} */
  #cmd;

  /** @type {Readonly<Record<ProbeTiming, number>>} */
  #timings;

  /** @param {LivenessProbeData} data */
  constructor(data) {

    super();
    this.#cmd = Object.freeze([...data.cmd]);
    this.#timings = Object.freeze(fromKeys(PROBE_TIMINGS, (field) => data[field]));
  }

  /** @returns {readonly string[]} the argv, frozen */
  get cmd() { return this.#cmd; }
  /** @returns {number} seconds between probes */
  get interval() { return this.#timings.interval; }
  /** @returns {number} seconds a probe may run */
  get timeout() { return this.#timings.timeout; }
  /** @returns {number} consecutive failures that mark the container unhealthy */
  get retries() { return this.#timings.retries; }
  /** @returns {number} seconds after start before a failure counts */
  get startPeriod() { return this.#timings.startPeriod; }

  /**
   * @param {LivenessProbe} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof LivenessProbe)) return false;
    return arraysEqual(this.cmd, other.cmd) && PROBE_TIMINGS.every((field) => this[field] === other[field]);
  }

  /** @returns {LivenessProbeData} every field present */
  toCanonical() {
    return { cmd: [...this.cmd], ...this.#timings };
  }

  /** @returns {{cmd: string[]} & Partial<Record<ProbeTiming, number>>} the command, and each timing off its default */
  serialize() {
    /** @type {{cmd: string[]} & Partial<Record<ProbeTiming, number>>} */
    const out = { cmd: [...this.cmd] };
    for (const field of PROBE_TIMINGS) {
      if (this[field] !== LivenessProbe.DEFAULTS[field]) out[field] = this[field];
    }
    return out;
  }
}

brandClass(LivenessProbe, 'LivenessProbe');

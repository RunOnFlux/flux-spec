import { brandClass } from '../identity.js';
import { deepFreeze } from '../deepFreeze.js';
import { assertCanonical, arraysEqual } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';

/**
 * How long a component has to exit after its stop signal before it is
 * killed. Immutable; every field required, so its two forms are the same.
 */
export class ShutdownSettings extends DomainObject {
  /**
   * @param {{gracefulTimeout: number}} data
   * @returns {ShutdownSettings}
   * @throws {TypeError} when the field is missing
   */
  static from(data) {
    assertCanonical('ShutdownSettings', data, ['gracefulTimeout']);
    return new ShutdownSettings(data);
  }

  #gracefulTimeout;

  constructor(data) {

    super();
    this.#gracefulTimeout = data.gracefulTimeout;
  }

  /** @returns {number} seconds */
  get gracefulTimeout() { return this.#gracefulTimeout; }

  /**
   * @param {*} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof ShutdownSettings && this.gracefulTimeout === other.gracefulTimeout;
  }

  /** @returns {{gracefulTimeout: number}} */
  toCanonical() { return { gracefulTimeout: this.gracefulTimeout }; }

  /** @returns {{gracefulTimeout: number}} */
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
   * @param {{type: string, cmd: string[], timeout: number}} data
   * @returns {PreStopHook}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('PreStopHook', data, ['type', 'cmd', 'timeout']);
    return new PreStopHook(data);
  }

  #type;

  #cmd;

  #timeout;

  constructor(data) {

    super();
    this.#type = data.type;
    this.#cmd = Object.freeze([...data.cmd]);
    this.#timeout = data.timeout;
  }

  /** @returns {'exec'} */
  get type() { return this.#type; }
  /** @returns {string[]} the argv, frozen */
  get cmd() { return this.#cmd; }
  /** @returns {number} seconds */
  get timeout() { return this.#timeout; }

  /**
   * @param {*} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof PreStopHook)) return false;
    return this.type === other.type && this.timeout === other.timeout && arraysEqual(this.cmd, other.cmd);
  }

  /** @returns {{type: string, cmd: string[], timeout: number}} */
  toCanonical() { return { type: this.type, cmd: [...this.cmd], timeout: this.timeout }; }

  /** @returns {{type: string, cmd: string[], timeout: number}} */
  serialize() { return this.toCanonical(); }
}

brandClass(PreStopHook, 'PreStopHook');

const PROBE_TIMINGS = Object.freeze(['interval', 'timeout', 'retries', 'startPeriod']);

/**
 * A command the container runtime runs on an interval to judge the container
 * healthy. Immutable. Owns its timing defaults, its equality and its two forms.
 */
export class LivenessProbe extends DomainObject {
  /** Default values for a probe's timings. `fillDefaults` applies them and `serialize` omits them. */
  static DEFAULTS = deepFreeze({
    interval: 30,
    timeout: 5,
    retries: 3,
    startPeriod: 10,
  });

  /**
   * Fill a probe's missing timings with their defaults. Mutates `blob` in
   * place and returns it.
   * @param {Object} blob
   * @returns {Object}
   */
  static fillDefaults(blob) {
    for (const [field, value] of Object.entries(LivenessProbe.DEFAULTS)) {
      if (blob[field] === undefined) blob[field] = value;
    }
    return blob;
  }

  /**
   * @param {{cmd: string[], interval: number, timeout: number, retries: number, startPeriod: number}} data
   * @returns {LivenessProbe}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('LivenessProbe', data, ['cmd', ...PROBE_TIMINGS]);
    return new LivenessProbe(data);
  }

  #cmd;

  #timings;

  constructor(data) {

    super();
    this.#cmd = Object.freeze([...data.cmd]);
    this.#timings = Object.freeze(Object.fromEntries(PROBE_TIMINGS.map((field) => [field, data[field]])));
  }

  /** @returns {string[]} the argv, frozen */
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
   * @param {*} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof LivenessProbe)) return false;
    return arraysEqual(this.cmd, other.cmd) && PROBE_TIMINGS.every((field) => this[field] === other[field]);
  }

  /** @returns {Object} every field present */
  toCanonical() {
    return { cmd: [...this.cmd], ...this.#timings };
  }

  /** @returns {Object} the command, and each timing off its default */
  serialize() {
    const out = { cmd: [...this.cmd] };
    for (const field of PROBE_TIMINGS) {
      if (this[field] !== LivenessProbe.DEFAULTS[field]) out[field] = this[field];
    }
    return out;
  }
}

brandClass(LivenessProbe, 'LivenessProbe');

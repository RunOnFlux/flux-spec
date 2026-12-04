import { brandClass } from '../identity.js';
import { deepFreeze } from '../deepFreeze.js';
import { assertCanonical } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';
import { given } from '../given.js';

/** @import { PortProtocol } from './types.js' */

/** @import { PortData } from '../v9Types.js' */

/** @import { PortWire } from '../v9Types.js' */

/** @import { MeshPortData } from '../v9Types.js' */

/** @import { MeshPortWire } from '../v9Types.js' */

const PORT_FIELDS = Object.freeze(['containerPort', 'hostPort', 'protocol']);

/**
 * A port a component publishes: a container port bound to a host port, over a
 * protocol. Immutable. Owns its default, its equality and its two forms.
 */
export class Port extends DomainObject {
  /**
   * Default values for a port's fields. `withDefaults` applies them and `serialize` omits them.
   * @type {Readonly<{protocol: import('./types.js').PortProtocol}>}
   */
  static DEFAULTS = deepFreeze({ protocol: 'tcp' });

  /**
   * A port with its protocol defaulted.
   * @param {PortWire} wire - one port as submitted
   * @returns {PortData}
   */
  static withDefaults(wire) {
    return { ...wire, protocol: given(wire.protocol, Port.DEFAULTS.protocol) };
  }

  /**
   * @param {PortData} data - the canonical form
   * @returns {Port}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('Port', data, PORT_FIELDS);
    return new Port(data);
  }

  /** @type {number} */
  #containerPort;

  /** @type {number} */
  #hostPort;

  /** @type {PortProtocol} */
  #protocol;

  /** @param {PortData} data */
  constructor(data) {

    super();
    this.#containerPort = data.containerPort;
    this.#hostPort = data.hostPort;
    this.#protocol = data.protocol;
  }

  /** @returns {number} */
  get containerPort() { return this.#containerPort; }
  /** @returns {number} */
  get hostPort() { return this.#hostPort; }
  /** @returns {PortProtocol} */
  get protocol() { return this.#protocol; }

  /**
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof Port)) return false;
    return this.containerPort === other.containerPort
      && this.hostPort === other.hostPort
      && this.protocol === other.protocol;
  }

  /** @returns {PortData} every field present */
  toCanonical() {
    return { containerPort: this.containerPort, hostPort: this.hostPort, protocol: this.protocol };
  }

  /** @returns {PortWire} the protocol omitted at its default */
  serialize() {
    /** @type {PortWire} */
    const out = { containerPort: this.containerPort, hostPort: this.hostPort };
    if (this.protocol !== Port.DEFAULTS.protocol) out.protocol = this.protocol;
    return out;
  }
}

brandClass(Port, 'Port');

const MESH_PORT_FIELDS = Object.freeze(['containerPort', 'protocol']);

/**
 * A container port a component advertises to the other members of its mesh,
 * reached over the overlay and bound to no host port. Immutable.
 */
export class MeshPort extends DomainObject {
  /**
   * Default values for a mesh port's fields. `withDefaults` applies them and `serialize` omits them.
   * @type {Readonly<{protocol: import('./types.js').PortProtocol}>}
   */
  static DEFAULTS = deepFreeze({ protocol: 'tcp' });

  /**
   * A mesh port with its protocol defaulted.
   * @param {MeshPortWire} wire - one mesh port as submitted
   * @returns {MeshPortData}
   */
  static withDefaults(wire) {
    return { ...wire, protocol: given(wire.protocol, MeshPort.DEFAULTS.protocol) };
  }

  /**
   * @param {MeshPortData} data - the canonical form
   * @returns {MeshPort}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('MeshPort', data, MESH_PORT_FIELDS);
    return new MeshPort(data);
  }

  /** @type {number} */
  #containerPort;

  /** @type {PortProtocol} */
  #protocol;

  /** @param {MeshPortData} data */
  constructor(data) {

    super();
    this.#containerPort = data.containerPort;
    this.#protocol = data.protocol;
  }

  /** @returns {number} */
  get containerPort() { return this.#containerPort; }
  /** @returns {PortProtocol} */
  get protocol() { return this.#protocol; }

  /**
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof MeshPort)) return false;
    return this.containerPort === other.containerPort && this.protocol === other.protocol;
  }

  /** @returns {MeshPortData} every field present */
  toCanonical() {
    return { containerPort: this.containerPort, protocol: this.protocol };
  }

  /** @returns {MeshPortWire} the protocol omitted at its default */
  serialize() {
    /** @type {MeshPortWire} */
    const out = { containerPort: this.containerPort };
    if (this.protocol !== MeshPort.DEFAULTS.protocol) out.protocol = this.protocol;
    return out;
  }
}

brandClass(MeshPort, 'MeshPort');

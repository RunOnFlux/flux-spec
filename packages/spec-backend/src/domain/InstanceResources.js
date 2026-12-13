import { deepFreeze } from '@runonflux/flux-spec';
import {
  readRecord, required, optional, orNull, listOf, tableOf, shapeOf, isString, isText, isNumber, isDate, isObject,
} from '../provider/fieldChecks.js';

/**
 * A component's block in an instance's resources: what the node created for
 * that component, each entry written before the thing it names is created. Blocks
 * are keyed by the component's key (componentKeysFor), which outlives its
 * name: a rename changes the hosted instance, never its resources.
 *
 *   identifier    the docker name; the volume file stem and the mount directory
 *                 name. Fixed once the block exists.
 *   image         { reference, digest | null }
 *   hostPorts     [{ port, opened: ['ufw' | 'upnp'] }]
 *   volume        null | { file, disk, fsUuid, mountDir }; null for a stateless component.
 *                 fsUuid is the filesystem UUID the node stamped the image with, or
 *                 null while it vouches for none: the image is not formatted yet, or
 *                 was formatted before the node recorded stamps
 *   mountSources  [{ path, kind: 'file' | 'dir' }]
 *   syncFolder    null | { id, path }
 *   aliases       the network aliases the container was created with
 *   mesh          null | { name }, the mesh member name the container runs as
 *   tls           null | { dir }, the reserved mount the issued certificate is written into
 */
export const COMPONENT_RESOURCE_FIELDS = Object.freeze(/** @type {const} */ ([
  'identifier', 'image', 'hostPorts', 'volume', 'mountSources', 'syncFolder', 'aliases', 'mesh', 'tls',
]));

/** The fields of the stored document. */
export const RESOURCES_DOCUMENT_FIELDS = Object.freeze(/** @type {const} */ (['name', 'replica', 'placedAt', 'network', 'components']));

/** @import { ComponentResourceBlock } from './types.js' */
/** @import { SyncFolder } from './types.js' */
/** @import { FieldChecks, FieldGuard } from '../provider/types.js' */
/** @import { NewBlockFacts } from './types.js' */
/** @import { InstanceResourcesFields } from './types.js' */
/** @import { InstanceResourcesDocument } from './types.js' */

/**
 * @param {string} component
 * @param {unknown} block
 */
function assertBlock(component, block) {
  if (!isObject(block) || !isText(block['identifier'])) {
    throw new Error(`InstanceResources: component ${component} has no identifier`);
  }
}

/** @type {FieldGuard<SyncFolder>} */
export const isSyncFolder = shapeOf({ id: isString, path: isString });
/** @param {unknown} value @returns {value is 'ufw'|'upnp'} */
const isOpener = (value) => value === 'ufw' || value === 'upnp';
/** @param {unknown} value @returns {value is 'file'|'dir'} */
const isSourceKind = (value) => value === 'file' || value === 'dir';

/** @type {FieldGuard<ComponentResourceBlock>} */
const isBlock = shapeOf({
  identifier: isText,
  image: shapeOf({ reference: isString, digest: orNull(isString) }),
  hostPorts: listOf(shapeOf({ port: isNumber, opened: listOf(isOpener) })),
  volume: orNull(shapeOf({
    file: isString, disk: isString, fsUuid: orNull(isString), mountDir: isString,
  })),
  mountSources: listOf(shapeOf({ path: isString, kind: isSourceKind })),
  syncFolder: orNull(isSyncFolder),
  aliases: listOf(isString),
  mesh: orNull(shapeOf({ name: isString })),
  tls: orNull(shapeOf({ dir: isString })),
});

/**
 * The check for each field of a stored resources document: the fields the
 * constructor takes, each one but the name absent on a document stored before it.
 * @type {FieldChecks<InstanceResourcesFields>}
 */
export const RESOURCES_DOCUMENT_CHECKS = Object.freeze({
  name: required(isText),
  replica: optional(orNull(isString)),
  placedAt: optional(orNull(isDate)),
  network: optional(orNull(shapeOf({ name: isString }))),
  components: optional(tableOf(isBlock)),
});

/**
 * InstanceResources — every physical resource this node created for an app
 * instance it runs, under the name it was created with. It belongs to the
 * instance's HostedInstance by the instance's name and replica, and it never
 * leaves the node.
 *
 * It holds the names, paths, ports and digests this host created or
 * placed, each already readable on the host from docker or the filesystem,
 * and never a value from inside a sealed spec that the host merely passes
 * through: no environment, no image credentials, no telemetry endpoints or
 * keys, no key material.
 *
 * It holds when this node took the instance, `placedAt`: how long the node has
 * held the instance's data. The install that creates the record dates it and a
 * rebuild that recreates the instance's volumes dates it again; nothing else
 * changes it, so a redeploy that keeps the data keeps the date. Null on a record
 * that has not been dated.
 */
export class InstanceResources {
  /** @type {string} */
  #name;

  /** @type {?string} */
  #replica;

  /** @type {?number} */
  #placedAt;

  /** @type {?Readonly<{name: string}>} */
  #network;

  /** @type {Readonly<Record<string, ComponentResourceBlock>>} */
  #components;

  /**
   * @param {InstanceResourcesFields} opts
   */
  constructor({
    name, replica = null, placedAt = null, network = null, components = {},
  }) {
    if (typeof name !== 'string' || !name) throw new Error('InstanceResources requires the instance\'s name');
    if (placedAt !== null && !(placedAt instanceof Date && Number.isFinite(placedAt.getTime()))) {
      throw new Error(`InstanceResources: ${name}: placedAt is a date or null`);
    }
    if (network !== null && (typeof network !== 'object' || typeof network.name !== 'string')) {
      throw new Error(`InstanceResources: ${name}: the network is a name or null`);
    }
    if (components === null || typeof components !== 'object' || Array.isArray(components)) {
      throw new Error(`InstanceResources: ${name}: components is a block per component key`);
    }
    for (const [component, block] of Object.entries(components)) assertBlock(component, block);
    this.#name = name;
    this.#replica = replica;
    this.#placedAt = placedAt === null ? null : placedAt.getTime();
    this.#network = network === null ? null : deepFreeze(structuredClone(network));
    this.#components = deepFreeze(structuredClone(components));
    Object.freeze(this);
  }

  /**
   * Create from a stored document: name, replica, placedAt, network,
   * components, and nothing else. A store's own fields are the store's to
   * take off before this is called.
   * @param {object} doc
   * @returns {InstanceResources}
   */
  static deserialize(doc) {
    const foreign = Object.keys(doc).filter((key) => !RESOURCES_DOCUMENT_FIELDS.some((known) => known === key));
    if (foreign.length) throw new Error(`InstanceResources: not a resources field: ${foreign.join(', ')}`);
    return new InstanceResources(readRecord(doc, RESOURCES_DOCUMENT_CHECKS, 'InstanceResources: a stored document'));
  }

  /**
   * A component's block as the node first writes it, when it starts
   * provisioning the component: the names it already knows, and nothing
   * provisioned yet.
   * @param {NewBlockFacts} facts
   *   image: the reference the component is pulled by; aliases: the network
   *   aliases the container is created with
   * @returns {ComponentResourceBlock}
   */
  static newBlock({
    identifier, image, syncFolder = null, aliases = [],
  }) {
    if (typeof identifier !== 'string' || !identifier) throw new Error('InstanceResources: a block requires an identifier');
    if (typeof image !== 'string' || !image) throw new Error(`InstanceResources: ${identifier}: a block requires an image reference`);
    if (!Array.isArray(aliases) || aliases.some((alias) => typeof alias !== 'string' || !alias)) {
      throw new Error(`InstanceResources: ${identifier}: aliases are names`);
    }
    return {
      identifier,
      image: { reference: image, digest: null },
      hostPorts: [],
      volume: null,
      mountSources: [],
      syncFolder: syncFolder === null ? null : { id: syncFolder.id, path: syncFolder.path },
      aliases: [...aliases],
      mesh: null,
      tls: null,
    };
  }

  get name() { return this.#name; }

  get replica() { return this.#replica; }

  /** When this node took the instance, or null before it is dated. */
  get placedAt() { return this.#placedAt === null ? null : new Date(this.#placedAt); }

  /** The app's docker network, or null before the node has named it. */
  get network() { return this.#network; }

  /** A block per component key. */
  get components() { return this.#components; }

  /**
   * A component's block, or null before the node has started on it.
   * @param {string} component - the component's key
   * @returns {?ComponentResourceBlock}
   */
  component(component) {
    return Object.hasOwn(this.#components, component) ? this.#components[component] ?? null : null;
  }

  /**
   * Every container identifier it holds.
   * @returns {string[]}
   */
  identifiers() {
    return Object.values(this.#components).map((block) => block.identifier);
  }

  /**
   * The block of the component whose container has an identifier, or null.
   * @param {string} identifier
   * @returns {?ComponentResourceBlock}
   */
  blockOf(identifier) {
    return Object.values(this.#components).find((block) => block.identifier === identifier) ?? null;
  }

  /**
   * The id of every syncthing folder it holds.
   * @returns {string[]}
   */
  syncFolderIds() {
    return Object.values(this.#components).flatMap((block) => (block.syncFolder ? [block.syncFolder.id] : []));
  }

  /**
   * The block of the component whose syncthing folder has an id, or null. The
   * folder's directory is the block's `syncFolder.path`.
   * @param {string} folderId
   * @returns {?ComponentResourceBlock}
   */
  blockOfSyncFolder(folderId) {
    return Object.values(this.#components).find((block) => block.syncFolder && block.syncFolder.id === folderId) ?? null;
  }

  /** @returns {InstanceResourcesDocument} the stored document */
  serialize() {
    return {
      name: this.#name,
      replica: this.#replica,
      placedAt: this.placedAt,
      network: this.#network === null ? null : structuredClone(this.#network),
      components: structuredClone(this.#components),
    };
  }
}

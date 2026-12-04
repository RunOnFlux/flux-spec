import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { base32Encode } from './base32.js';
import { ValidationError } from './ValidationError.js';
import { meshComponentSlot, MESH_NODE_SLOT } from './mesh.js';
import { CODES } from './errorCodes.js';

/**
 * Which component a spec's component is, as opposed to the name it answers to.
 *
 * Everything a node holds for a component — its container, its data, its
 * Syncthing folder — is keyed by the component's key, which never changes for
 * the component's life. A component that first appears in a v1-v8 message is
 * keyed by its name at that moment. One that first appears in a v9 message is
 * minted a key from that message, and every later update carries it forward:
 * under a new name when the update says so with `renamedFrom`, and never to a
 * component added again later under a removed one's name.
 *
 * The key is the full hash, as the app identity is: a key anyone could collide
 * would put two components on one container and one volume.
 *
 * A component's mesh address is derived from its key (meshComponentSlot), so a
 * key is minted again, with a counter, until its address is held by no other
 * component of the app and is not the node's own: every node takes the same
 * steps and reaches the same key, and nothing beyond the key is stored.
 */

const KEY_TAG = 'flux-component';

/**
 * A minted key: `c` then the 32 bytes of its hash in lower-case base32. 256
 * bits fill 51 characters and one bit of the 52nd, so a key ends in `a` or `q`.
 */
const KEY_PATTERN = /^c[a-z2-7]{51}[aq]$/;

const MESSAGE_HASH_PATTERN = /^[a-f0-9]{64}$/;

/**
 * Whether a string is a minted component key.
 *
 * @param {unknown} value
 * @returns {value is string}
 */
export function isComponentKey(value) {
  return typeof value === 'string' && KEY_PATTERN.test(value);
}

/**
 * @param {string} appIdentity
 * @param {string} messageHash
 * @param {string} name
 * @param {number} attempt
 * @returns {string}
 */
function mint(appIdentity, messageHash, name, attempt) {
  // consensus: component-key-mint-message
  const text = `${KEY_TAG}\n${appIdentity}\n${messageHash}\n${name}${attempt === 0 ? '' : `\n${attempt}`}`;
  return `c${base32Encode(sha256(utf8ToBytes(text)))}`;
}

/**
 * @param {string} name
 * @param {string} message
 * @param {string} code
 * @param {string} value
 * @returns {import('./types.js').ErrorEntryInput}
 */
function renamedFromEntry(name, message, code, value) {
  return {
    path: ['components', name, 'renamedFrom'], code, message, value,
  };
}

/**
 * The predecessor component each component of `spec` continues, by name, or
 * null for a component that is new, by the continuation rule:
 *  1. a component with `renamedFrom` continues the predecessor component of
 *     that name, which must exist and be named by no other component;
 *  2. every other component continues the predecessor component of its own
 *     name, unless step 1 claimed it;
 *  3. every component left is new.
 *
 * @param {import('./spec/FluxAppSpecBase.js').FluxAppSpecBase} spec
 * @param {?string[]} previousNames - the component names of the version this
 *   spec updates; null for a registration
 * @returns {Map<string, ?string>}
 * @throws {ValidationError} UNKNOWN_REFERENCE for `renamedFrom` on a
 *   registration or naming no predecessor component; DUPLICATE_VALUE for two
 *   components continuing one predecessor
 */
export function componentContinuations(spec, previousNames) {
  const previous = previousNames === null ? null : new Set(previousNames);
  const names = spec.componentNames();
  const errors = [];
  const continued = new Map();
  const claimedBy = new Map();
  for (const name of names) {
    const from = /** @type {{renamedFrom?: ?string}} */ (spec.getComponent(name)).renamedFrom ?? null;
    if (from === null) continue;
    if (previous === null) {
      errors.push(renamedFromEntry(name, 'a registration continues no component', CODES.UNKNOWN_REFERENCE, from));
    } else if (!previous.has(from)) {
      errors.push(renamedFromEntry(name, `the version this updates has no component "${from}"`, CODES.UNKNOWN_REFERENCE, from));
    } else {
      claimedBy.set(from, [...(claimedBy.get(from) ?? []), name]);
      continued.set(name, from);
    }
  }
  for (const [from, claimants] of claimedBy) {
    if (claimants.length < 2) continue;
    for (const name of claimants) {
      errors.push(renamedFromEntry(name, `component "${from}" is continued by ${claimants.join(' and ')}`, CODES.DUPLICATE_VALUE, from));
    }
  }
  if (errors.length > 0) throw new ValidationError(errors);

  for (const name of names) {
    if (continued.has(name)) continue;
    // consensus: component-key-continuation
    continued.set(name, previous !== null && previous.has(name) && !claimedBy.has(name) ? name : null);
  }
  return new Map(names.map((name) => [name, continued.get(name)]));
}

/**
 * The key of each component of `spec`, by its name in `spec`: a v1-v8 spec's
 * components are keyed by their names; a v9 component that continues a
 * predecessor (componentContinuations) takes its key, and the new ones, in
 * name order, are minted a key from this message whose mesh address is free.
 *
 * @overload
 * @param {import('./spec/FluxAppSpecBase.js').FluxAppSpecBase} spec
 * @param {object} context
 * @param {?Map<string, string>} context.previous - the keys of the version this
 *   spec updates, by name; null for a registration. A v1-v8 predecessor's are
 *   its names.
 * @param {string|undefined} [context.appIdentity] - the identity of the app the spec is a
 *   version of: a v9 registration's minted identity, or the name of an app
 *   registered before v9. Needed only for a v9 spec, the only one that mints
 * @param {string|undefined} [context.messageHash] - the hash of the message carrying the spec;
 *   needed only for a v9 spec
 * @returns {Map<string, string>}
 * @throws {ValidationError} as componentContinuations; DUPLICATE_VALUE for two
 *   continuing components whose keys give one mesh address, or one whose key
 *   gives the node's
 */
/**
 * @param {import('./spec/FluxAppSpecBase.js').FluxAppSpecBase} spec
 * @param {{previous?: ?Map<string, string>|undefined, appIdentity?: string|undefined, messageHash?: string|undefined}} [context]
 *   absent only from an untyped caller, and refused below
 * @returns {Map<string, string>}
 */
export function componentKeysFor(spec, { previous, appIdentity, messageHash } = {}) {
  if (previous !== null && !(previous instanceof Map)) {
    throw new TypeError('componentKeysFor: previous must be a Map of name to key, or null for a registration');
  }
  const names = spec.componentNames();
  if (spec.version < 9) return new Map(names.map((name) => [name, name]));

  if (typeof appIdentity !== 'string' || appIdentity === '') {
    throw new TypeError(`componentKeysFor: appIdentity must be the app's identity, got ${appIdentity}`);
  }
  if (typeof messageHash !== 'string' || !MESSAGE_HASH_PATTERN.test(messageHash)) {
    throw new TypeError(`componentKeysFor: messageHash must be 64 lower-case hex characters, got ${messageHash}`);
  }

  const continuations = componentContinuations(spec, previous === null ? null : [...previous.keys()]);
  const keys = new Map();
  // mesh address -> the component holding it, null for the node's own
  /** @type {Map<number, ?string>} */
  const holders = new Map([[MESH_NODE_SLOT, null]]);
  const errors = [];
  for (const name of names) {
    const from = continuations.get(name);
    if (from === null || from === undefined) continue;
    const key = previous?.get(from);
    if (key === undefined) continue;
    const slot = meshComponentSlot(spec.name, key);
    if (holders.has(slot)) {
      const holder = holders.get(slot);
      errors.push({
        path: ['components', name],
        code: CODES.DUPLICATE_VALUE,
        message: `its key gives the mesh address ${holder === null ? 'the node holds' : `component ${holder} holds`}`,
        value: key,
      });
    } else {
      holders.set(slot, name);
    }
    keys.set(name, key);
  }
  if (errors.length > 0) throw new ValidationError(errors);

  for (const name of [...names].sort()) {
    if (keys.has(name)) continue;
    let attempt = 0;
    let key = mint(appIdentity, messageHash, name, attempt);
    while (holders.has(meshComponentSlot(spec.name, key))) {
      attempt += 1;
      key = mint(appIdentity, messageHash, name, attempt);
    }
    holders.set(meshComponentSlot(spec.name, key), name);
    keys.set(name, key);
  }
  return new Map(names.map((name) => [name, keys.get(name)]));
}

/**
 * The names each component of a version held before the one it holds now, by
 * key, in the order it last held them, oldest first: what a cluster that stored
 * a member under an earlier name still asks for. A component carries its former
 * names from the version it continues, and a rename adds the name it held
 * there. A component new in this version, under any name, holds none.
 *
 * @param {Map<string, string>} keys - this version's keys by name (componentKeysFor)
 * @param {object} context
 * @param {?Map<string, string>} context.previous - the keys of the version this
 *   one updates, by name; null for a registration
 * @param {?Map<string, string[]>} context.previousFormerNames - that version's
 *   former names by key; null when it has none
 * @returns {Map<string, string[]>} by key, only for components that held another name
 */
export function formerNamesFor(keys, { previous, previousFormerNames }) {
  if (!(keys instanceof Map)) throw new TypeError('formerNamesFor: keys must be a Map of name to key');
  if (previous !== null && !(previous instanceof Map)) {
    throw new TypeError('formerNamesFor: previous must be a Map of name to key, or null for a registration');
  }
  if (previousFormerNames !== null && !(previousFormerNames instanceof Map)) {
    throw new TypeError('formerNamesFor: previousFormerNames must be a Map of key to names, or null');
  }
  const previousNameOf = new Map([...(previous ?? new Map())].map(([name, key]) => [key, name]));
  const former = new Map();
  for (const [name, key] of keys) {
    const held = previousFormerNames?.get(key) ?? [];
    const last = previousNameOf.get(key);
    const names = last === undefined || last === name
      ? held
      : [...held.filter((n) => n !== name), last];
    if (names.length > 0) former.set(key, names);
  }
  return former;
}

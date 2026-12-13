/**
 * Property names that no spec document may use as a map key.
 *
 * Every name here is an own property of `Object.prototype`, plus
 * `prototype` and `constructor`. Two distinct hazards, both of which a
 * second implementation in another language would not reproduce:
 *
 *   - `__proto__` is the severe one. Assigning to it sets an object's
 *     prototype instead of creating a property, so any code that rebuilds a
 *     document key-by-key drops it without error. A key that disappears on
 *     the way to the hash is a key outside the signature, and it is still
 *     present in the wire form that reaches the container.
 *   - The rest are inherited property names, so a presence test written as
 *     `key in obj` answers true against a map that does not contain the key
 *     at all. An implementation doing an ordinary map lookup answers false,
 *     and the two disagree about whether the same gossiped document is
 *     valid.
 *
 * Held as a literal rather than derived from
 * `Object.getOwnPropertyNames(Object.prototype)` on purpose: this list
 * decides which documents the network accepts, so it must not shift when a
 * JavaScript engine adds a property to `Object.prototype`.
 *
 * The schemas carry the same list in `$defs/reservedKeyName`; this constant
 * is the source both it and `findReservedKeys` are kept in step with.
 */
export const RESERVED_KEY_NAMES = Object.freeze([
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  '__proto__',
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'prototype',
  'toLocaleString',
  'toString',
  'valueOf',
]);

const RESERVED = new Set(RESERVED_KEY_NAMES);

/**
 * One step down a document, linked to the step above it; null above the root.
 * @typedef {{parent: ?Trail, segment: import('./types.js').PathSegment}} Trail
 */

/**
 * Walk a {parent, segment} trail back to a root-first segment array.
 *
 * @param {?Trail} trail
 * @returns {import('./types.js').PathSegment[]}
 */
function materialise(trail) {
  /** @type {import('./types.js').PathSegment[]} */
  const path = [];
  for (let link = trail; link !== null; link = link.parent) path.push(link.segment);
  return path.reverse();
}

/**
 * Whether any map key in a document uses a reserved name. Iterative, as
 * findReservedKeys is, and holding no path: a clean document allocates only
 * its walk.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function holdsReservedKey(value) {
  /** @type {object[]} */
  const stack = [];
  if (value !== null && typeof value === 'object') stack.push(value);
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const child = node[i];
        if (child !== null && typeof child === 'object') stack.push(child);
      }
      continue;
    }
    for (const key of Object.keys(node)) {
      if (RESERVED.has(key)) return true;
      const child = Reflect.get(node, key);
      if (child !== null && typeof child === 'object') stack.push(child);
    }
  }
  return false;
}

/**
 * Walk a document and return the path of every map key using a reserved
 * name, deepest-first order of discovery.
 *
 * The schemas reject these names through `propertyNames` on each key map,
 * which is the form an independent implementation reads. This is the
 * backstop for what a schema cannot cover: documents validated outside JSON
 * Schema entirely (content manifest slot names), and any key map added to a
 * schema later without wiring up the reference.
 *
 * @param {unknown} value - Any parsed document.
 * @returns {import('./types.js').PathSegment[][]} Segment paths, empty if the document
 *   is clean. Segments rather than a dotted string because a reserved key can
 *   sit under an attacker-chosen map key — a manifest slot name, a mount
 *   destination — which may itself contain a dot. Rendering is renderPath's job.
 */
export function findReservedKeys(value) {
  if (!holdsReservedKey(value)) return [];
  const found = [];
  // Iterative: a recursive scan overflows the stack on a deeply nested
  // document, and this runs on untrusted input before anything has bounded it.
  // Stopping early instead would be worse than crashing — it would let a
  // reserved key hide below whatever depth the walk gave up at.
  // The trail is a linked list of {parent, segment}, not an array per node.
  // Copying a growing array at every level makes the walk quadratic in depth,
  // which on untrusted input turns this hardening into the DoS it exists to
  // prevent: a 32k-deep document took 5.6 seconds. A link is O(1), and the
  // array is materialised only for the few nodes that actually hit.
  /** @type {Array<[any, ?Trail]>} */
  const stack = [[value, null]];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [node, trail] = top;
    if (node === null || typeof node !== 'object') continue;

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) stack.push([node[i], { parent: trail, segment: i }]);
      continue;
    }

    for (const key of Object.keys(node)) {
      const childTrail = { parent: trail, segment: key };
      if (RESERVED.has(key)) found.push(materialise(childTrail));
      stack.push([node[key], childTrail]);
    }
  }
  return found;
}

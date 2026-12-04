/**
 * Cross-copy identity.
 *
 * npm hoists one version of a package and nests the rest, so a consumer can hold two
 * copies of this one. Two copies are two class objects, and `instanceof` compares
 * class identity — every check then answers false, silently. Widening version ranges
 * lowers the odds of a second copy; only a mark carried by the object removes the
 * consequence.
 *
 * A branded class gets a `Symbol.for` tag on its prototype and a `[Symbol.hasInstance]`
 * that tests for the tag. Call sites keep writing `instanceof` and start working across
 * copies.
 *
 * Everything here is scoped by MAJOR. Two majors are two wire contracts and must never
 * claim each other's instances.
 */

/**
 * Major version of this package. Asserted against package.json by identity.test.js —
 * read at runtime it would need fs from ESM, and injected it would need a build step.
 */
export const IDENTITY_MAJOR = 1;

const NAMESPACE = `@runonflux/flux-spec:v${IDENTITY_MAJOR}`;

/**
 * A key every copy of this major resolves to the same symbol. `Symbol.for` looks up a
 * process-wide registry, so this is the one thing two copies can share.
 *
 * @param {string} name
 * @returns {symbol}
 */
export function sharedKey(name) {
  return Symbol.for(`${NAMESPACE}:${name}`);
}

/**
 * The Map on globalThis under `key`, made by whichever copy of this major asks
 * first, so every copy in the process reads and writes the same one.
 *
 * A symbol-keyed globalThis slot cannot be declared to the compiler
 * (microsoft/TypeScript#36813), so what the Map holds is stated here: every
 * copy stores the same kind of entry under the same key.
 *
 * @template K, V
 * @param {symbol} key - a `sharedKey`
 * @returns {Map<K, V>}
 */
export function sharedMap(key) {
  /** @type {unknown} */
  const held = Reflect.get(globalThis, key);
  if (held instanceof Map) return /** @type {Map<K, V>} */ (held);
  /** @type {Map<K, V>} */
  const created = new Map();
  Reflect.set(globalThis, key, created);
  return created;
}

/**
 * Brand `cls` so `instanceof cls` tests the mark instead of class identity.
 *
 * Subclasses inherit the method, so it checks `this`: invoked on anything but `cls`
 * it defers to the ordinary prototype walk. Without that, `x instanceof FluxAppSpecV9`
 * would inherit the base's brand check and return true for a V8.
 *
 * @template {(abstract new (...args: never) => unknown) & {prototype: object}} T
 * @param {T} cls
 * @param {string} name - Stable across versions; it is the wire form of the identity.
 * @returns {T}
 */
export function brandClass(cls, name) {
  const tag = sharedKey(name);
  // On the prototype, non-enumerable: inherited by every instance, invisible to
  // canonicalJson, JSON.stringify and spread, and unaffected by a frozen instance.
  Object.defineProperty(cls.prototype, tag, { value: true });
  Object.defineProperty(cls, Symbol.hasInstance, {
    value: function hasInstance(/** @type {unknown} */ obj) {
      if (this !== cls) return Function.prototype[Symbol.hasInstance].call(this, obj);
      return obj != null && Reflect.get(Object(obj), tag, obj) === true;
    },
  });
  return cls;
}

const DUPLICATE_REPORTED = sharedKey('duplicateReported');

/**
 * Report that a second copy of this package is loaded, once per process.
 *
 * A warning rather than a throw: with identity branded a duplicate is survivable, and
 * refusing to load would turn a packaging mistake into a dead node. The point is that
 * the operator sees the real cause, not the symptom it produces three layers up.
 *
 * @param {string} detail - What was seen twice.
 */
export function reportDuplicateCopy(detail) {
  if (Reflect.get(globalThis, DUPLICATE_REPORTED)) return;
  Reflect.set(globalThis, DUPLICATE_REPORTED, true);
  console.warn(
    `@runonflux/flux-spec: two copies of this package are loaded in one process (${detail}). `
    + 'Identity is branded so this is survivable, but it wastes memory and means the '
    + 'installed tree resolved two versions. Run `npm ls @runonflux/flux-spec` and dedupe.',
  );
}

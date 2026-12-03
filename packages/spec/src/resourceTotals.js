import { CODES } from './errorCodes.js';

/**
 * The one shape for "how big is this app", and the one computation behind it.
 *
 * A node asks this question from two different vantages. Holding a readable
 * spec it can add the components up itself; holding a sealed one it can only
 * read the cleartext summary the owner attached. Both answer in the shape
 * below, in these field names, so a caller screens candidates without knowing
 * which kind of spec it is holding — which is what lets the cheap sealed check
 * run across every candidate and a decrypt happen only for the one selected.
 *
 * A null answer means "I cannot tell from here" — a sealed v8 spec, whose
 * format carries no summary at all — and is not an answer of zero.
 *
 * Units are in the field names on purpose: `memory` that is silently megabytes
 * next to `storage` that is silently gigabytes is how two callers come to
 * disagree.
 *
 * `hostDiskGb` is included rather than left to the caller for the same reason.
 * The node's real constraint is persistent storage plus the container root
 * filesystem plus swap, and a caller that forgets one of the three admits an
 * app the node cannot hold.
 *
 * @typedef {object} ResourceTotals
 * @property {number} cpu            - cores
 * @property {number} memoryMb       - megabytes of RAM
 * @property {number} storageGb      - declared persistent storage
 * @property {number} rootFsGb       - container root filesystem budget
 * @property {number} swapGb         - swap
 * @property {number} hostDiskGb     - storageGb + rootFsGb + swapGb, the disk
 *                                     the node must actually reserve
 * @property {number} componentCount - number of components
 */

/**
 * The fields a sealed container stores in the clear: every total but the derived `hostDiskGb`.
 * @typedef {Omit<ResourceTotals, 'hostDiskGb'>} StoredResourceTotals
 */

/**
 * The resource fields read off one component: a component instance, a decrypted
 * blob, a deployment component, or a fixture. Spec components declare persistent
 * storage as an object (`persistentStorage.sizeGb`); deployment components
 * flatten it to `storage`. Each reader decides what it does with a field that is
 * absent or not a number.
 * @typedef {object} ComponentResources
 * @property {unknown} [cpu] - cores
 * @property {unknown} [memory] - megabytes of RAM
 * @property {unknown} [rootFsGb]
 * @property {unknown} [swapGb]
 * @property {unknown} [storage] - a deployment component's persistent storage, GB
 * @property {?{sizeGb?: unknown}} [persistentStorage] - a spec component's persistent storage
 */

/**
 * The one formula for host disk, in GB: persistent storage plus the container
 * root filesystem budget plus swap. Every caller that needs the number goes
 * through here or through `componentHostDiskGb`, so a term cannot be added in
 * one place and forgotten in another — a copy that drops one admits an app the
 * node cannot hold, and prices it as if the term were free.
 *
 * @param {number} storageGb - declared persistent storage
 * @param {number} rootFsGb  - container root filesystem budget
 * @param {number} swapGb    - swap
 * @returns {number}
 */
export function hostDiskGb(storageGb, rootFsGb, swapGb) {
  return storageGb + rootFsGb + swapGb;
}

/**
 * Host disk for a single component, reading its fields permissively.
 *
 * The formula has one definition; the *reading* of its three inputs comes in
 * two, and both are wanted. `sumResourceTotals` is strict — it holds
 * constructed components whose types the class layer already fixed, and a
 * silent 0 there means free to the pricer and fits-on-any-node to the capacity
 * gate, so anything unreadable throws. This one holds whatever its caller has:
 * a component instance, a decrypted blob, a `deepMerge` product, a fixture
 * carrying only the fields its test cares about. An absent field is 0 here,
 * and so is anything else that is not a finite number — a `NaN` reaching the
 * arithmetic would compare false against every limit and let the check it
 * feeds pass by doing nothing.
 *
 * Both component shapes are read: spec components declare persistent storage
 * as an object (`persistentStorage.sizeGb`), deployment components flatten it
 * to `storage`.
 *
 * @param {ComponentResources} comp
 * @returns {number}
 */
export function componentHostDiskGb(comp) {
  const ps = comp.persistentStorage;
  return hostDiskGb(
    finiteOrZero(ps ? ps.sizeGb : comp.storage),
    finiteOrZero(comp.rootFsGb),
    finiteOrZero(comp.swapGb),
  );
}

/**
 * @param {unknown} value
 * @returns {number} the value if it is a finite number, otherwise 0
 */
function finiteOrZero(value) {
  return Number.isFinite(value) ? /** @type {number} */ (value) : 0;
}

/**
 * Read one resource field, refusing anything that is not a number.
 *
 * Coercion belongs at the legacy ingestion boundary — where a v2 spec's string
 * port becomes a number — and every caller here is downstream of it, holding a
 * constructed component whose types the class layer already fixed. Coercing
 * again would be a second, weaker copy of that boundary, and the failure it
 * produces is worse than the input: a missing value silently becomes 0, and 0
 * is the most dangerous possible answer for both of this function's jobs. Zero
 * means free to the pricer and fits-on-any-node to the capacity gate.
 *
 * Exported because the free-update rules need the same refusal for the same
 * reason: they decide whether an update is free by comparing a new component's
 * resources against the old one's, and `newComp.cpu > oldComp.cpu` is false when
 * the old value is absent — so an absent field would grade any increase as free.
 * One reader, one message, one place the reasoning lives.
 *
 * @param {unknown} value
 * @param {string} component - component name, for the message
 * @param {string} field
 * @param {string} [subject] - the caller, for the message
 * @returns {number}
 * @throws {TypeError} if the value is absent or not a finite number
 */
export function readResourceField(value, component, field, subject = 'sumResourceTotals') {
  if (!Number.isFinite(value)) {
    throw new TypeError(
      `${subject}: component "${component}" field ${field} must be a finite number, got ${JSON.stringify(value)}`,
    );
  }
  return /** @type {number} */ (value);
}

/**
 * Sum a component collection into the canonical shape.
 *
 * Per-replica overrides may only change `ports` and `env`, never resources, so
 * one app's totals are the same on every node that runs it — the deployment
 * view and the spec view cannot diverge.
 *
 * Strict: a field that is present but not a number, or absent where one is
 * required, throws rather than counting as zero. See readResourceField.
 *
 * @param {?Record<string, ComponentResources>|ComponentResources[]} components - component instances
 * @returns {ResourceTotals}
 * @throws {TypeError} if any component carries a non-numeric resource field
 */
export function sumResourceTotals(components) {
  const entries = Array.isArray(components)
    ? components.map((c, index) => /** @type {[string, ComponentResources]} */ ([String(index), c]))
    : Object.entries(components || {});

  // Cores are the one fractional figure. Each is read into whole millionths
  // and the millionths are added as integers, so the total is the decimal sum
  // the components spell: 0.1 + 0.2 is 0.3 and 0.75 three times is 2.25.
  let cpuMicro = 0;
  let memoryMb = 0;
  let storageGb = 0;
  let rootFsGb = 0;
  let swapGb = 0;

  for (const [name, c] of entries) {
    cpuMicro += Math.round(readResourceField(c.cpu, name, 'cpu') * 1e6);
    memoryMb += readResourceField(c.memory, name, 'memory');
    rootFsGb += readResourceField(c.rootFsGb, name, 'rootFsGb');
    swapGb += readResourceField(c.swapGb, name, 'swapGb');

    // Spec components declare persistent storage as an object; deployment
    // components flatten it to `storage`. Read whichever this one has. A
    // component carrying neither declares no persistent storage and counts as
    // zero — the contract componentHostDiskGb already holds, so this stays
    // permissive about the object's absence while staying strict about its
    // contents.
    const ps = c.persistentStorage;
    if (ps !== undefined && ps !== null) {
      storageGb += readResourceField(ps.sizeGb, name, 'persistentStorage.sizeGb');
    } else if (c.storage !== undefined) {
      storageGb += readResourceField(c.storage, name, 'storage');
    }
  }

  return {
    cpu: cpuMicro / 1e6,
    memoryMb,
    storageGb,
    rootFsGb,
    swapGb,
    hostDiskGb: hostDiskGb(storageGb, rootFsGb, swapGb),
    componentCount: entries.length,
  };
}

/**
 * The fields a sealed container stores in the clear. `hostDiskGb` is derived
 * on read rather than stored, so a stored summary cannot disagree with itself.
 */
/** @type {ReadonlyArray<keyof StoredResourceTotals>} */
export const STORED_RESOURCE_KEYS = Object.freeze([
  'cpu', 'memoryMb', 'storageGb', 'rootFsGb', 'swapGb', 'componentCount',
]);

/**
 * Rebuild the full shape from a stored summary, deriving `hostDiskGb`.
 *
 * @param {?Partial<StoredResourceTotals>} stored
 * @returns {ResourceTotals|null}
 */
export function resourceTotalsFromStored(stored) {
  if (!stored) return null;
  const storageGb = stored.storageGb ?? 0;
  const rootFsGb = stored.rootFsGb ?? 0;
  const swapGb = stored.swapGb ?? 0;
  return {
    cpu: stored.cpu ?? 0,
    memoryMb: stored.memoryMb ?? 0,
    storageGb,
    rootFsGb,
    swapGb,
    hostDiskGb: hostDiskGb(storageGb, rootFsGb, swapGb),
    componentCount: stored.componentCount ?? 0,
  };
}

/**
 * Reduce a component collection to just the stored fields.
 *
 * @param {?Record<string, ComponentResources>|ComponentResources[]} components
 * @returns {StoredResourceTotals} a summary in the wire shape
 */
export function storedResourceTotals(components) {
  const totals = sumResourceTotals(components);
  return /** @type {StoredResourceTotals} */ (Object.fromEntries(STORED_RESOURCE_KEYS.map((key) => [key, totals[key]])));
}

/**
 * Which stored fields disagree with the components they claim to summarise.
 *
 * A cleartext summary on a sealed container is a promise about contents nobody
 * can check until they hold the key. Understating it wins scheduling slots the
 * app cannot honour; overstating it is a denial of service against the owner's
 * own app. Whoever does hold the key is the only party that can ever compare
 * the two, so it checks — otherwise the summary is authenticated (it rides the
 * AAD) but never audited, and "signed by the owner" is not the same as "true".
 *
 * Both sides round `cpu` identically, so exact comparison is correct here.
 *
 * Returns validation entries rather than a bespoke shape: the only caller is
 * an unseal that must refuse the container, and handing it entries means the
 * numbers reach the consumer in `meta` instead of being flattened into prose
 * at the throw site. `['resources', key]` is where the summary actually lives
 * on the wire — `SealedSpecV9.serialize()` emits it as a top-level
 * `resources` object keyed by STORED_RESOURCE_KEYS.
 *
 * @param {?Partial<StoredResourceTotals>} stored - the summary carried in the clear
 * @param {?Record<string, ComponentResources>|ComponentResources[]} components - the real components
 * @returns {Array<{path: string[], code: string, message: string,
 *   meta: {declared: number, actual: number}}>} empty when they agree
 */
export function resourceTotalsMismatch(stored, components) {
  if (!stored) return [];
  const actual = sumResourceTotals(components);
  return STORED_RESOURCE_KEYS
    .filter((key) => (stored[key] ?? 0) !== actual[key])
    .map((key) => {
      const declared = stored[key] ?? 0;
      return {
        path: ['resources', key],
        code: CODES.RESOURCE_SUMMARY_MISMATCH,
        message: `declared ${declared}, actual ${actual[key]}`,
        meta: { declared, actual: actual[key] },
      };
    });
}

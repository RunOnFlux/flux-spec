import { FluxAppSpecBase } from '@runonflux/flux-spec';
import { SealedSpecV8 } from './SealedSpecV8.js';
import { SealedSpecV9 } from './SealedSpecV9.js';

/**
 * A cleartext version's class, read for its `deserialize` door, which every
 * registered version defines.
 * @typedef {typeof FluxAppSpecBase & {deserialize(doc: import('@runonflux/flux-spec').SpecBlob,
 *   context?: import('@runonflux/flux-spec').ValidationContext): FluxAppSpecBase}} DeserializingClass
 */

/**
 * Deserialize a wire-form spec document into the correct spec class.
 *
 * Returns a cleartext `FluxAppSpecBase` subclass (v1-v9 cleartext) or an
 * `SealedSpecBase` subclass (v8 or v9 encrypted) depending on the wire
 * shape. Callers branch with `instanceof SealedSpecBase` — they never
 * sniff fields like `enterprise` or `encrypted` to decide what they're
 * holding.
 *
 * Each encrypted class owns its own wire-form detector via `matchesWire`;
 * this function just consults them in order. Adding a new encrypted type
 * is adding one line here and a `matchesWire` / `deserialize` pair on the
 * class.
 *
 * @param {import('@runonflux/flux-spec').SpecBlob} doc - Raw wire-form document (from DB, message, etc.)
 * @param {{chain?: import('@runonflux/flux-spec').Chain, height?: number}} [context] - the
 *   chain the document is on, which every v1-v8 and sealed v8 door requires;
 *   `height`, when the document does not carry its own, is the height its rules
 *   are judged at
 * @returns {import('../types.js').StoredSpec}
 */
export function deserializeSpec(doc, context = {}) {
  if (SealedSpecV8.matchesWire(doc)) return SealedSpecV8.deserialize(doc, context);
  if (SealedSpecV9.matchesWire(doc)) return SealedSpecV9.deserialize(doc);

  const VersionClass = /** @type {DeserializingClass|undefined} */ (FluxAppSpecBase.getVersionClass(doc.version));
  if (!VersionClass) {
    throw new Error(`deserializeSpec: no spec class registered for version ${doc.version}`);
  }
  // The chain reaches every door; the rest of the context reaches the cleartext
  // door only. The encrypted classes above take a sealed wire document and
  // answer the encryption question themselves, from the envelope they are
  // holding.
  return VersionClass.deserialize(doc, context);
}

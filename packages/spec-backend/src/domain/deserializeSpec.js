import { SealedSpecV8 } from './SealedSpecV8.js';
import { SealedSpecV9 } from '@runonflux/flux-spec';
import { versionClassFor, legacyVersionClassFor } from '../spec/versionClassFor.js';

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
 * @param {import('../spec/types.js').LegacyReadContext} context - the
 *   chain the document is on, which every door requires;
 *   `height`, when the document does not carry its own, is the height its rules
 *   are judged at
 * @returns {import('../types.js').StoredSpec}
 */
export function deserializeSpec(doc, context) {
  if (SealedSpecV8.matchesWire(doc)) return SealedSpecV8.deserialize(doc, context);
  if (SealedSpecV9.matchesWire(doc)) return SealedSpecV9.deserialize(doc, context);

  const VersionClass = versionClassFor(doc.version);
  if (!VersionClass) {
    throw new Error(`deserializeSpec: there is no spec version ${doc.version}`);
  }
  // The chain reaches every door; the rest of the context reaches the cleartext
  // door only. The encrypted classes above take a sealed wire document and
  // answer the encryption question themselves, from the envelope they are
  // holding.
  return VersionClass.deserialize(doc, context);
}

/**
 * Deserialize a wire-form v1-v8 spec document: the reader of a legacy
 * message, whose spec only a v1-v8 class reads.
 *
 * @param {import('@runonflux/flux-spec').SpecBlob} doc - Raw wire-form document
 * @param {import('../spec/types.js').LegacyReadContext} context - as `deserializeSpec`
 * @returns {import('../types.js').StoredLegacySpec}
 * @throws {Error} for a document no v1-v8 class reads
 */
export function deserializeLegacySpec(doc, context) {
  if (SealedSpecV8.matchesWire(doc)) return SealedSpecV8.deserialize(doc, context);
  const VersionClass = legacyVersionClassFor(doc.version);
  if (!VersionClass) {
    throw new Error(`deserializeLegacySpec: no v1-v8 spec reads a version ${doc.version} document`);
  }
  return VersionClass.deserialize(doc, context);
}

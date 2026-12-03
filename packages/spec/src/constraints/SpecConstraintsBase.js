/**
 * Base class for network-wide validation constants.
 *
 * Each spec version has its own SpecConstraintsVN subclass.
 *
 * Scope: this class holds ONLY constants that `validateSemantics` reads.
 * Constants that are purely enforced by the JSON schema (field max lengths,
 * patterns, enums) are NOT duplicated here — the schema is the source of
 * truth for those, no JS code reads them.
 *
 * Things that DO live here:
 *   - Resource caps (used by per-app sum check; can't be expressed in JSON Schema)
 *   - Reserved name lists (app names, mount source names)
 *   - Port banned/premium ranges (when port walkthrough wires them up)
 *   - Anything else that requires class-side semantic enforcement
 *
 * Resource limits are derived from the bound NodeTier subclass — one-way
 * dependency. SpecConstraints consumes NodeTier; NodeTier knows nothing
 * about SpecConstraints.
 */
export class SpecConstraintsBase {
  /**
   * Maximum app resources allowed across all components.
   * Derived from the bound NodeTier subclass.
   * @returns {import('./NodeTierBase.js').NodeTierResources}
   * @throws {Error} on the base: each version defines its own
   */
  static get resourceLimits() {
    throw new Error('Not implemented: resourceLimits');
  }
}

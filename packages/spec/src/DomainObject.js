/**
 * The base of every object a spec is built of: the spec, its placement,
 * assignment and telemetry, its components and each of their parts.
 *
 * A domain object owns its equality and its two forms, explicitly:
 * `equals`, `toCanonical()` for signing and the content hash, `serialize()`
 * for the sparse wire and storage form. Each class defines them itself.
 *
 * Its state is its own, so it has no JSON form of itself: `JSON.stringify`
 * throws rather than write `{}`, and canonical JSON refuses it. It enters
 * text only through one of its forms.
 */
export class DomainObject {
  /** @throws {TypeError} always: a domain object is written through serialize() or toCanonical() */
  toJSON() {
    throw new TypeError(`${this.constructor.name}: a domain object is written with serialize() or toCanonical(), never JSON.stringify`);
  }
}

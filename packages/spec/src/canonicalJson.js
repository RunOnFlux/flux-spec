import { MAX_DOCUMENT_DEPTH } from './depth.js';

/**
 * Serialize a JSON value to its canonical UTF-8 JSON text, conforming to
 * RFC 8785 (JSON Canonicalization Scheme).
 *
 * This is the byte string that gets hashed and signed. It is produced by
 * building the text directly — never by sorting a JavaScript object and
 * stringifying the result. That distinction is the whole point of this
 * module:
 *
 *   - A JavaScript object cannot express lexicographic key order. The
 *     language enumerates integer-like keys first, in ascending numeric
 *     order, whatever order they were inserted in. `{"1":…,"9":…,"10":…}`
 *     is the only enumeration a JS object can produce, but RFC 8785 requires
 *     `"1"`, `"10"`, `"9"`.
 *   - Rebuilding an object key-by-key (`acc[key] = …`) silently discards a
 *     key named `__proto__`, because that assignment is defined to set the
 *     prototype rather than create a property. A key that never reaches the
 *     serializer is a key outside the signature.
 *
 * Both failures vanish when the text is built from a sorted key array with
 * no intermediate object. Ordering belongs to serialization, not to the
 * in-memory value.
 *
 * Conformance is deliberate rather than incidental: an independent
 * implementation can use any off-the-shelf RFC 8785 library instead of
 * reimplementing these rules from our prose, and our published conformance
 * vectors (`vectors/canonicalJson.json`) assert the exact output text.
 *
 * This function is faithful, not corrective: it serializes every own
 * enumerable key it is given, including reserved names. Rejecting keys is
 * validation's job (`findReservedKeys`, and the schemas' `propertyNames`).
 * Keeping the two separate is what makes a tampered document fail signature
 * verification rather than get quietly cleaned up on the way to the hash.
 *
 * @param {unknown} value - Any JSON-representable value.
 * @returns {string} Canonical JSON text.
 * @throws {TypeError} If the value is not representable as JSON.
 */
export function canonicalJson(value) {
  /** @type {string[]} */
  const parts = [];
  write(value, parts, '', 0);
  return parts.join('');
}

/**
 * Compare two property names by UTF-16 code unit, as RFC 8785 section 3.2.3
 * requires.
 *
 * Written out rather than passing no comparator to `Array.prototype.sort`.
 * The default comparator happens to do exactly this for strings, but the
 * ordering here is a wire format: it must be obvious that it is not
 * `localeCompare`, whose result varies by locale and would make the signed
 * bytes depend on the machine that produced them.
 *
 * Note this orders by code *unit*, not code point — a non-BMP character
 * sorts by its leading surrogate (U+1F600 begins 0xD83D, so it precedes
 * U+FFFD). An implementation that sorts UTF-8 byte strings gets the opposite
 * answer and must convert first.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function byCodeUnit(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Append the canonical text of `value` to `parts`.
 *
 * @param {any} value - any value; what JSON cannot represent is refused
 * @param {string[]} parts
 * @param {string} path - JSON path of `value`, for error messages.
 * @param {number} depth - how deep `value` nests in the document
 */
function write(value, parts, path, depth) {
  const at = path || '<root>';

  // The serializer recurses, so a document nested deeply enough would
  // overflow the stack here rather than produce a canonical form. Bounded so
  // it refuses cleanly — see depth.js.
  if (depth > MAX_DOCUMENT_DEPTH) {
    throw new TypeError(`canonicalJson: ${at} nests deeper than the maximum of ${MAX_DOCUMENT_DEPTH} levels`);
  }

  if (value === null) {
    parts.push('null');
    return;
  }

  switch (typeof value) {
    case 'boolean':
      parts.push(value ? 'true' : 'false');
      return;

    case 'number':
      // JSON has no encoding for these, so JSON.stringify invents one: NaN
      // and Infinity both become `null`, changing the document silently.
      // A signed document must never be silently different from the value
      // it was derived from.
      if (!Number.isFinite(value)) {
        throw new TypeError(`canonicalJson: ${at} is ${value}, which JSON cannot represent`);
      }
      // Number formatting is the one part of RFC 8785 delegated to the
      // language: section 3.2.2.3 defers to ECMAScript Number::toString,
      // which is exactly what JSON.stringify emits.
      parts.push(JSON.stringify(value));
      return;

    case 'string':
      // JSON.stringify already implements the escaping RFC 8785 requires —
      // two-character escapes where they exist, lowercase \u00xx for the
      // remaining control characters, everything else literal.
      parts.push(JSON.stringify(value));
      return;

    case 'bigint':
      throw new TypeError(`canonicalJson: ${at} is a BigInt, which JSON cannot represent`);

    case 'undefined':
      // JSON.stringify drops an undefined object member entirely — the field
      // disappears from the signed form with no error, which is the same
      // failure as a swallowed key.
      throw new TypeError(`canonicalJson: ${at} is undefined, which JSON cannot represent`);

    case 'function':
    case 'symbol':
      throw new TypeError(`canonicalJson: ${at} is a ${typeof value}, which JSON cannot represent`);

    default:
      break;
  }

  // `toJSON` would substitute a different value for the one we were handed,
  // bypassing canonicalization entirely — a Date, for instance, would sign
  // as a string nobody chose.
  if (typeof value.toJSON === 'function') {
    throw new TypeError(`canonicalJson: ${at} defines toJSON, which would bypass canonicalization`);
  }

  // Plain data only. A value of any other kind keeps state the serializer
  // cannot see — private fields, a Map's entries — and writes as `{}`, so two
  // different ones would sign the same. A domain object enters a signed form
  // through its own `toCanonical()`.
  if (!Array.isArray(value)) {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`canonicalJson: ${at} is a ${value.constructor?.name ?? 'non-plain object'}, not plain data`);
    }
  }

  if (Array.isArray(value)) {
    parts.push('[');
    for (let i = 0; i < value.length; i += 1) {
      if (i > 0) parts.push(',');
      write(value[i], parts, `${path}[${i}]`, depth + 1);
    }
    parts.push(']');
    return;
  }

  const keys = Object.keys(value).sort(byCodeUnit);
  parts.push('{');
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(key), ':');
    write(value[key], parts, path ? `${path}.${key}` : key, depth + 1);
  }
  parts.push('}');
}

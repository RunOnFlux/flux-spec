import { entriesOf, hasOwnKey } from '@runonflux/flux-spec/internal';

/**
 * Whether a value is of type T.
 * @template T
 * @typedef {(value: unknown) => value is T} Guard
 */

/**
 * A check for each field a stored record of type R holds: the guard its value
 * passes, and whether every record holds it, as R states. A guard may admit
 * less than R's field allows, never more.
 *
 * @template {object} R
 * @typedef {{readonly [K in keyof R]-?: {} extends Pick<R, K>
 *   ? {readonly is: Guard<Exclude<R[K], undefined>>, readonly required: false}
 *   : {readonly is: Guard<R[K]>, readonly required: true}}} FieldChecks
 */

/**
 * The named fields of a stored record, each checked against its check: a field
 * the record does not hold is left out, unless its check or `present` requires it.
 *
 * @template {object} R
 * @template {keyof R & string} K
 * @template {K} [Q=never]
 * @param {object} record
 * @param {FieldChecks<R>} checks
 * @param {readonly K[]} fields
 * @param {string} what - the record, for the error
 * @param {readonly Q[]} [present] - fields this read requires beyond those the checks require
 * @returns {Pick<R, K> & Required<Pick<R, Q>>}
 * @throws {Error} when a required field is absent or a field holds a value its guard refuses
 */
export function readFields(record, checks, fields, what, present = []) {
  /** @type {Record<string, unknown>} */
  const read = {};
  for (const field of fields) {
    const value = Reflect.get(record, field);
    const check = checks[field];
    if (value === undefined) {
      if (check.required || present.some((wanted) => wanted === field)) throw new Error(`${what} stores no ${field}`);
    } else if (check.is(value)) {
      read[field] = value;
    } else {
      throw new Error(`${what} stores ${field} of the wrong type`);
    }
  }
  // Each field read passed the guard its check in FieldChecks<R> declares for it,
  // and each field required is among them.
  return /** @type {Pick<R, K> & Required<Pick<R, Q>>} */ (read);
}

/**
 * Every field a check names, read as `readFields` reads it.
 *
 * @template {object} R
 * @param {object} record
 * @param {FieldChecks<R>} checks
 * @param {string} what
 * @returns {Pick<R, keyof R & string>}
 */
export function readRecord(record, checks, what) {
  return readFields(record, checks, Object.keys(checks).filter((field) => hasOwnKey(checks, field)), what);
}

/** @param {unknown} value @returns {value is string} */
export const isString = (value) => typeof value === 'string';
/** @param {unknown} value @returns {value is string} */
export const isText = (value) => typeof value === 'string' && value.length > 0;
/** @param {unknown} value @returns {value is number} */
export const isNumber = (value) => typeof value === 'number';
/** @param {unknown} value @returns {value is number} */
export const isInteger = (value) => Number.isInteger(value);
/** @param {unknown} value @returns {value is boolean} */
export const isBoolean = (value) => typeof value === 'boolean';
/** @param {unknown} value @returns {value is Date} */
export const isDate = (value) => value instanceof Date;
/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * @template T
 * @param {Guard<T>} is
 * @returns {Guard<T|null>}
 */
export const orNull = (is) => (value) => value === null || is(value);

/**
 * @template T
 * @param {Guard<T>} is
 * @returns {Guard<T[]>}
 */
export const listOf = (is) => (value) => Array.isArray(value) && value.every(is);

/**
 * @template T
 * @param {Guard<T>} is
 * @returns {Guard<Record<string, T>>}
 */
export function tableOf(is) {
  /** @param {unknown} value @returns {value is Record<string, T>} */
  const guard = (value) => isObject(value) && Object.values(value).every(is);
  return guard;
}

/**
 * Whether a value is an object holding each of `fields` with a value its guard admits.
 * @template {Record<string, unknown>} T
 * @param {{[K in keyof T]-?: Guard<T[K]>}} fields
 * @returns {Guard<T>}
 */
export function shapeOf(fields) {
  /** @param {unknown} value @returns {value is T} */
  const guard = (value) => isObject(value) && entriesOf(fields).every(([field, is]) => is(value[field]));
  return guard;
}

/**
 * A field every record holds.
 * @template T
 * @param {Guard<T>} is
 * @returns {{readonly is: Guard<T>, readonly required: true}}
 */
export const required = (is) => ({ is, required: true });

/**
 * A field a record may leave out.
 * @template T
 * @param {Guard<T>} is
 * @returns {{readonly is: Guard<T>, readonly required: false}}
 */
export const optional = (is) => ({ is, required: false });

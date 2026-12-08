/**
 * The types of an app message: what an owner signs to register an app, and to
 * update one.
 */
export const APP_EVENT_TYPE = Object.freeze(/** @type {const} */ ({
  REGISTER: 'fluxappregister',
  UPDATE: 'fluxappupdate',
}));

/** The names v1-v8 messages were first signed under, each read as its APP_EVENT_TYPE. */
export const LEGACY_APP_EVENT_TYPE = Object.freeze(/** @type {const} */ ({
  REGISTER: 'zelappregister',
  UPDATE: 'zelappupdate',
}));

/** @typedef {typeof APP_EVENT_TYPE[keyof typeof APP_EVENT_TYPE]} AppEventType */

/**
 * Whether a value is an app message's type.
 * @param {unknown} value
 * @returns {value is AppEventType}
 */
export function isAppEventType(value) {
  return value === APP_EVENT_TYPE.REGISTER || value === APP_EVENT_TYPE.UPDATE;
}

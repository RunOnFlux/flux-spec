import Ajv from 'ajv';
import { readFileSync } from 'node:fs';

/**
 * The compiled validator, built on first use and kept.
 *
 * Not at module scope: an importer that never validates a bootstrap config does
 * not pay for the compile, and a missing `config/bootstrap-schema.json` fails the
 * one call that needs it rather than the package's import.
 *
 * @type {import('ajv').ValidateFunction|null}
 */
let validate = null;

/** @returns {import('ajv').ValidateFunction} */
function getValidator() {
  if (validate) return validate;

  const schema = JSON.parse(
    readFileSync(new URL('../../config/bootstrap-schema.json', import.meta.url), 'utf8'),
  );
  // Plain Ajv: the schema is draft-07 and uses no formats. strict:false so a
  // hand-authored draft-07 schema does not trip 2020-strict authoring checks.
  const ajv = new (/** @type {typeof Ajv.default} */ (/** @type {unknown} */ (Ajv)))({ allErrors: true, strict: false });
  validate = ajv.compile(schema);
  return validate;
}

/**
 * Validate a bootstrap calibration config against config/bootstrap-schema.json.
 *
 * The schema (draft-07, additionalProperties:false) is the guard against an
 * unknown or misspelt field reaching the encoder.
 *
 * @param {object} config - parsed bootstrap config
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateBootstrapConfig(config) {
  const check = getValidator();
  if (check(config)) return { valid: true, errors: [] };
  const errors = (check.errors || []).map(
    (e) => `${e.instancePath || '(root)'} ${e.message}`,
  );
  return { valid: false, errors };
}

import v9SubmissionSchema from '../../schemas/v9/submission.schema.js';

/** @typedef {keyof typeof v9SubmissionSchema.properties} V9FieldName */

/**
 * A schema for some of a v9 document's top-level fields, each held to the
 * submission schema's own rule for it. Build it once: the validator for a
 * schema is compiled the first time that schema object is checked.
 *
 * @param {readonly V9FieldName[]} fields - the fields it describes
 * @param {readonly V9FieldName[]} required - those of them a document must hold
 * @returns {import('../types.js').JsonSchema}
 */
export function v9FieldsSchema(fields, required) {
  return Object.freeze({
    $schema: v9SubmissionSchema.$schema,
    type: 'object',
    required: [...required],
    properties: Object.fromEntries(fields.map((field) => [field, v9SubmissionSchema.properties[field]])),
    $defs: v9SubmissionSchema.$defs,
  });
}

/**
 * The validation error vocabulary.
 *
 * Every `ValidationError` entry carries a `code` from this table. The code is
 * the stable, machine-readable identity of what failed; `message` is prose
 * derived from it and is explicitly NOT part of the contract — a consumer that
 * branches on message text is doing what this table exists to replace.
 *
 * That split is what makes the prose safe to improve.
 *
 * Identity is the pair (code, path): `MISSING_FIELD` at `['owner']` and
 * `MISSING_FIELD` at `['name']` are different failures. The code carries
 * whatever the path does not, which is why an invariant spanning two keys
 * (PLACEMENT_IDENTITY_MISMATCH, on targetIps and targetOutpoints) is one code
 * rather than two.
 *
 * PHRASES is the presentation half, and lives here for the same reason
 * schemas/v9/messages.js exists: presentation outside the thing it describes.
 * A phrase is the heading rendered when every entry in an error shares one
 * code — it names the class of problem that the per-entry messages detail.
 */

/** Structural failures — the schema population, mapped from ajv keywords. */
const STRUCTURAL = {
  MISSING_FIELD: 'required fields are missing',
  UNKNOWN_FIELD: 'unrecognised fields are present',
  WRONG_TYPE: 'fields have the wrong type',
  INVALID_VALUE: 'field values are malformed',
  OUT_OF_RANGE: 'field values fall outside their permitted bounds',
  DUPLICATE_VALUE: 'a value that must be unique is claimed twice',
  RESERVED_NAME: 'a value the platform reserves for itself is claimed',
  UNKNOWN_REFERENCE: 'a reference names something the spec does not declare',
  SELF_REFERENCE: 'a reference points back at the thing that declares it',
  KEY_VALUE_MISMATCH: 'a map key disagrees with the value it keys',
  UNSUPPORTED_COMBINATION: 'two declarations that cannot hold together are both present',
  RESERVED_PROPERTY_NAME: 'reserved property names are present',
  DOCUMENT_TOO_DEEP: 'the document nests too deeply',
  DOCUMENT_TOO_LARGE: 'the document exceeds the maximum serialized size; meta.subject names it',
};

/** Named invariants — assertions no schema keyword expresses. */
const INVARIANT = {
  VERSION_MISMATCH: 'the document version is not the expected one',
  DEPRECATED_FIELD: 'deprecated fields are present',
  UNKNOWN_VALIDATION_PURPOSE: 'the requested validation purpose is not one this library defines',
  REFERRAL_IMMUTABLE: 'referral is fixed at first registration and cannot change',
  UNSIGNABLE_IDENTITY: 'an identity is named that no signature can be verified against',
  CONTENT_HASH_MISMATCH: 'the spec carried is not the spec the signature authorises',
  ERRORS_TRUNCATED: 'more problems were found than are listed',
  RESOURCE_SUMMARY_MISMATCH: 'the cleartext resource summary disagrees with the sealed components',
  FEATURE_SUMMARY_MISMATCH: 'the cleartext feature summary disagrees with the sealed spec',
  ENTERPRISE_BLOB_REQUIRED: 'an encrypted spec must carry its enterprise ciphertext',
  ENCRYPTED_PAYLOAD_MISROUTED: 'an encrypted payload reached the cleartext path',
  ENCRYPTED_SENTINEL_NOT_EMPTY: 'a field that must be an empty sentinel carries content',
  ENCRYPTION_REQUIRED: 'a feature that only works encrypted is present on a cleartext spec',
  ARCANE_REQUIRED: 'a feature whose machinery exists only on ArcaneOS is present',
  RESOURCE_TOTAL_EXCEEDED: 'the app-wide totals exceed what a single node provides',
  STORAGE_REQUIRED: 'a feature needs a persistent volume the component does not declare',
  DEPENDENCY_CYCLE: 'component dependencies form a cycle',
  MESH_INSTANCE_CAP_EXCEEDED: 'the mesh instance cap is exceeded',
  MESH_COLOCATED_PLACEMENT: 'mesh components are placed in a way colocation forbids',
  MESH_PORTS_REQUIRE_MESH: 'mesh ports are declared without a mesh',
  MESH_PORT_NAME_COLLISION: 'two mesh ports claim one name',
  DEPENDENCIES_CAP_EXCEEDED: 'the dependency cap is exceeded',
  PLACEMENT_MODE_MISMATCH: 'placement mode disagrees with the assignment it carries',
  PLACEMENT_IDENTITY_MISMATCH: 'placement targets disagree with the assignment identity',
  REPLICA_COUNT_EXCEEDED: 'the replica count is exceeded',
  INSTANCES_REPLICA_MISMATCH: 'instances and replica counts disagree',
  REGION_UNRESOLVED: 'a place the earlier version named has no form in this one',
};

/**
 * Wire failures — verdicts on untrusted chain bytes.
 *
 * Kept as their own group because these are the only codes that can come out
 * of a chain parse, and a reader should be able to see that at a glance.
 * Truncation stays separate from general malformation on purpose: a truncated
 * message we PUBLISHED means our own builder overflowed the 80-byte OP_RETURN,
 * which is an alert rather than a rejection, and folding the two together
 * would hide it.
 */
const WIRE = {
  PAYLOAD_LENGTH_MISMATCH: 'the payload length disagrees with the format it declares',
  MALFORMED_ENCODING: 'the bytes do not decode as the format they declare',
};

/** @type {Readonly<Record<string, string>>} */
export const PHRASES = Object.freeze({ ...STRUCTURAL, ...INVARIANT, ...WIRE });

/**
 * Each code, holding itself; the type holds this list to the phrase tables,
 * neither missing nor adding a code.
 * @type {{[K in keyof typeof STRUCTURAL | keyof typeof INVARIANT | keyof typeof WIRE]: K}}
 */
const codes = {
  MISSING_FIELD: 'MISSING_FIELD',
  UNKNOWN_FIELD: 'UNKNOWN_FIELD',
  WRONG_TYPE: 'WRONG_TYPE',
  INVALID_VALUE: 'INVALID_VALUE',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  DUPLICATE_VALUE: 'DUPLICATE_VALUE',
  RESERVED_NAME: 'RESERVED_NAME',
  UNKNOWN_REFERENCE: 'UNKNOWN_REFERENCE',
  SELF_REFERENCE: 'SELF_REFERENCE',
  KEY_VALUE_MISMATCH: 'KEY_VALUE_MISMATCH',
  UNSUPPORTED_COMBINATION: 'UNSUPPORTED_COMBINATION',
  RESERVED_PROPERTY_NAME: 'RESERVED_PROPERTY_NAME',
  DOCUMENT_TOO_DEEP: 'DOCUMENT_TOO_DEEP',
  DOCUMENT_TOO_LARGE: 'DOCUMENT_TOO_LARGE',
  VERSION_MISMATCH: 'VERSION_MISMATCH',
  DEPRECATED_FIELD: 'DEPRECATED_FIELD',
  UNKNOWN_VALIDATION_PURPOSE: 'UNKNOWN_VALIDATION_PURPOSE',
  REFERRAL_IMMUTABLE: 'REFERRAL_IMMUTABLE',
  UNSIGNABLE_IDENTITY: 'UNSIGNABLE_IDENTITY',
  CONTENT_HASH_MISMATCH: 'CONTENT_HASH_MISMATCH',
  ERRORS_TRUNCATED: 'ERRORS_TRUNCATED',
  RESOURCE_SUMMARY_MISMATCH: 'RESOURCE_SUMMARY_MISMATCH',
  FEATURE_SUMMARY_MISMATCH: 'FEATURE_SUMMARY_MISMATCH',
  ENTERPRISE_BLOB_REQUIRED: 'ENTERPRISE_BLOB_REQUIRED',
  ENCRYPTED_PAYLOAD_MISROUTED: 'ENCRYPTED_PAYLOAD_MISROUTED',
  ENCRYPTED_SENTINEL_NOT_EMPTY: 'ENCRYPTED_SENTINEL_NOT_EMPTY',
  ENCRYPTION_REQUIRED: 'ENCRYPTION_REQUIRED',
  ARCANE_REQUIRED: 'ARCANE_REQUIRED',
  RESOURCE_TOTAL_EXCEEDED: 'RESOURCE_TOTAL_EXCEEDED',
  STORAGE_REQUIRED: 'STORAGE_REQUIRED',
  DEPENDENCY_CYCLE: 'DEPENDENCY_CYCLE',
  MESH_INSTANCE_CAP_EXCEEDED: 'MESH_INSTANCE_CAP_EXCEEDED',
  MESH_COLOCATED_PLACEMENT: 'MESH_COLOCATED_PLACEMENT',
  MESH_PORTS_REQUIRE_MESH: 'MESH_PORTS_REQUIRE_MESH',
  MESH_PORT_NAME_COLLISION: 'MESH_PORT_NAME_COLLISION',
  DEPENDENCIES_CAP_EXCEEDED: 'DEPENDENCIES_CAP_EXCEEDED',
  PLACEMENT_MODE_MISMATCH: 'PLACEMENT_MODE_MISMATCH',
  PLACEMENT_IDENTITY_MISMATCH: 'PLACEMENT_IDENTITY_MISMATCH',
  REPLICA_COUNT_EXCEEDED: 'REPLICA_COUNT_EXCEEDED',
  INSTANCES_REPLICA_MISMATCH: 'INSTANCES_REPLICA_MISMATCH',
  REGION_UNRESOLVED: 'REGION_UNRESOLVED',
  PAYLOAD_LENGTH_MISMATCH: 'PAYLOAD_LENGTH_MISMATCH',
  MALFORMED_ENCODING: 'MALFORMED_ENCODING',
};

/**
 * Every code, as constants, so a typo is a ReferenceError and not a silent miss;
 * each constant's type is the code itself.
 */
export const CODES = Object.freeze(codes);

/**
 * ajv keyword -> code. Exhaustive over the keywords formatMessage handles, so
 * a keyword can never reach a consumer uncoded; `assertKeywordsCovered` in the
 * test suite is what keeps it that way as the schemas grow.
 *
 * The mapping is deliberately coarse. A 20-way mirror of ajv's vocabulary
 * would restate what `message` and `path` already say; the distinction
 * consumers branch on is "you left something out", "you sent something we
 * don't know" and "the value is wrong".
 */
/** @type {Readonly<Record<string, string>>} */
export const KEYWORD_CODES = Object.freeze({
  required: CODES.MISSING_FIELD,
  dependentRequired: CODES.MISSING_FIELD,

  additionalProperties: CODES.UNKNOWN_FIELD,
  unevaluatedProperties: CODES.UNKNOWN_FIELD,
  propertyNames: CODES.INVALID_VALUE,

  type: CODES.WRONG_TYPE,

  const: CODES.INVALID_VALUE,
  enum: CODES.INVALID_VALUE,
  format: CODES.INVALID_VALUE,
  pattern: CODES.INVALID_VALUE,
  oneOf: CODES.INVALID_VALUE,
  anyOf: CODES.INVALID_VALUE,
  if: CODES.INVALID_VALUE,

  minimum: CODES.OUT_OF_RANGE,
  maximum: CODES.OUT_OF_RANGE,
  exclusiveMinimum: CODES.OUT_OF_RANGE,
  exclusiveMaximum: CODES.OUT_OF_RANGE,
  multipleOf: CODES.OUT_OF_RANGE,
  minLength: CODES.OUT_OF_RANGE,
  maxLength: CODES.OUT_OF_RANGE,
  minItems: CODES.OUT_OF_RANGE,
  maxItems: CODES.OUT_OF_RANGE,
  minProperties: CODES.OUT_OF_RANGE,
  maxProperties: CODES.OUT_OF_RANGE,

  uniqueItems: CODES.DUPLICATE_VALUE,
});

/** The fallback for an ajv keyword the table has not been taught yet. */
export const DEFAULT_KEYWORD_CODE = CODES.INVALID_VALUE;

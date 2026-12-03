/**
 * Error codes for schema failures, keyed by where the rule sits in the schema.
 *
 * A schema keyword says how a value is wrong — a pattern did not match, a count
 * was exceeded — and that is all `KEYWORD_CODES` can read from it. What the rule
 * is FOR does not survive the trip: "watchtower is taken" and "that is not a
 * lowercase label" are both a string failing a constraint, and both would arrive
 * as INVALID_VALUE. This table is where a rule with an identity of its own
 * declares it, so a schema rule carries the same code a semantic rule would.
 *
 * An entry is a code, or a code and the `meta` that goes with it where the code
 * alone does not separate two rules at one location, so a consumer does not
 * have to read the English to tell them apart.
 *
 * Outside the schema, for the reasons in messages.js: these schemas are
 * published, and a code is our vocabulary rather than JSON Schema's. Addressed
 * the same way — `#/path/to/node/keyword` for one keyword, `#/path/to/node/*`
 * for every keyword at a node — and resolved against the live schemas by
 * schema-messages.test.js, so an entry for a rule that no longer exists fails
 * the build.
 *
 * One table serves both schemas. Every rule here is either in a shared `$def`
 * or added to both documents in the same position, so the two address it
 * identically; schema-messages.test.js resolves the keys against each schema
 * separately, and an entry that stops holding for one of them fails there.
 */

/**
 * A rule's code, or its code and the meta that separates it from another rule
 * at the same location.
 * @typedef {string | {code: string, meta?: Record<string, unknown>}} SchemaCodeEntry
 */

/** @type {Record<string, SchemaCodeEntry>} */
const v9Codes = {
  // Identity the platform keeps for itself.
  "#/$defs/hostPort/not": "RESERVED_NAME",
  "#/$defs/mountSource/not": "RESERVED_NAME",
  "#/$defs/customDomain/not": "RESERVED_NAME",
  "#/$defs/mount/properties/destination/not": "RESERVED_NAME",
  "#/$defs/mount/allOf/6/then/properties/destination/not": "RESERVED_NAME",
  "#/$defs/crossComponentMount/properties/destination/not": "RESERVED_NAME",

  // A feature that needs a volume, on a component that declares none.
  "#/$defs/persistentStorage/allOf/0/then/properties/mounts/maxProperties": "STORAGE_REQUIRED",
  "#/$defs/persistentStorage/allOf/0/then/properties/crossComponentMounts/maxProperties": "STORAGE_REQUIRED",
  "#/$defs/persistentStorage/allOf/0/then/properties/sync/type": "STORAGE_REQUIRED",

  // The overlay's own limits, and the ports that only exist inside one.
  "#/allOf/0/then/properties/instances/maximum": "MESH_INSTANCE_CAP_EXCEEDED",
  "#/allOf/0/then/properties/assignment/anyOf/1/properties/targetIps/additionalProperties/maxItems": "MESH_COLOCATED_PLACEMENT",
  "#/allOf/0/then/properties/assignment/anyOf/1/properties/targetOutpoints/additionalProperties/maxItems": "MESH_COLOCATED_PLACEMENT",
  "#/allOf/1/then/properties/components/additionalProperties/properties/meshPorts/maxProperties": "MESH_PORTS_REQUIRE_MESH",

  // An operator key names arbitrarily many nodes, so it cannot pin one.
  "#/allOf/2/then/properties/placement/properties/targetOperators/maxItems": "UNSUPPORTED_COMBINATION",
};

/** @type {Record<string, Record<string, SchemaCodeEntry>>} keyed by schema $id */
export const SCHEMA_CODES = {
  "https://runonflux.io/schemas/app-spec/v9/submission.schema.json": v9Codes,
  "https://runonflux.io/schemas/app-spec/v9/canonical.schema.json": v9Codes,
};

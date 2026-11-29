/**
 * Human-readable messages for schema failures, keyed by where the rule sits in
 * the schema.
 *
 * Presentation lives here, not in the schemas. The schemas state the contract
 * and nothing else, which is what makes them portable: `errorMessage` is not
 * standard JSON Schema, so a message embedded in one is invisible to every
 * consumer validating with anything but ajv — and ours are published.
 *
 * It also keeps validation and presentation from interfering. A keyword that
 * rewrites errors during validation can remove them, and an error removed is a
 * document reported valid; a table consulted while formatting cannot.
 *
 * `#/path/to/node/keyword` addresses one keyword; `#/path/to/node/*` covers
 * every keyword at that node. That address is the rule's location in this
 * document, NOT ajv's `schemaPath` — see `absolutePath` in schema.js for why the
 * two differ. Keys are checked against the live schemas by
 * schema-messages.test.js, so a message for a rule that does not exist fails
 * the build rather than sitting unreachable.
 */

/**
 * Rules that live in a shared `$def`, or that were added to both documents in
 * the same position, so both schemas address them identically. Spread into each
 * table below rather than written out twice: a rule with one address must not be
 * able to acquire two different messages.
 */
const sharedMessages = {
  "#/$defs/hostPort/not": "this port is reserved for FluxOS services and cannot be a hostPort",
  "#/$defs/containerPath/pattern": "must be an absolute path in canonical form - no '.', '..' or empty segments, and no trailing slash",
  "#/$defs/mountSource/pattern": "invalid characters in mount source",
  "#/$defs/mountSource/not": "reserved mount source name: the volume root, its parent, or an entry the platform keeps at the volume root (backup, .stfolder, .stignore, lost+found, .flux-op, io.runonflux)",
  "#/$defs/customDomain/not": "this is a reserved platform domain",
  "#/$defs/stignorePattern/allOf/0/not": "pattern flags like (?d), (?i) are not allowed in stignore exclude patterns",
  "#/$defs/stignorePattern/allOf/1/not": "pattern contains a parent-directory traversal segment '..'",
  "#/$defs/stignorePattern/allOf/2/not": "pattern references a syncthing internal (.stfolder, .stignore, .stversions, .sttmp)",
  "#/$defs/stignorePattern/allOf/3/not": "pattern starts or ends with whitespace, which syncthing trims",
  "#/$defs/stignorePattern/allOf/4/not": "directives #include and #escape are not allowed in stignore exclude patterns",
  "#/$defs/stignorePattern/allOf/5/not": "pattern is only a negation with nothing after it",
  "#/$defs/mount/properties/destination/not": "/io.runonflux/tls/ is reserved for platform-managed backend-TLS certificates",
  "#/$defs/mount/allOf/5/then/properties/destination/pattern": "atomic slots must live under /io.runonflux/ (reserved namespace)",
  "#/$defs/mount/allOf/6/then/properties/destination/not": "/io.runonflux/ is reserved for atomic content slots",
  "#/$defs/crossComponentMount/properties/destination/not": "/io.runonflux/ is reserved for atomic content slots, and a cross-mount is never one",
  "#/$defs/persistentStorage/allOf/0/then/properties/mounts/maxProperties": "mounts require persistent storage - raise sizeGb above 0 or remove the mounts",
  "#/$defs/persistentStorage/allOf/0/then/properties/crossComponentMounts/maxProperties": "crossComponentMounts require persistent storage - raise sizeGb above 0 or remove them",
  "#/$defs/persistentStorage/allOf/0/then/properties/sync/type": "sync replicates the persistent volume - raise sizeGb above 0 or remove sync",
  "#/allOf/0/then/properties/instances/maximum": "instances exceeds the mesh cap of 20 - every instance peers with every other, so a mesh app is sized for clustered workloads",
  "#/allOf/0/then/properties/assignment/anyOf/1/properties/targetIps/additionalProperties/maxItems": "mesh derives one overlay address per component per node, so co-located replicas would collide - pin at most one replica per node when network.mesh is true",
  "#/allOf/0/then/properties/assignment/anyOf/1/properties/targetOutpoints/additionalProperties/maxItems": "mesh derives one overlay address per component per node, so co-located replicas would collide - pin at most one replica per node when network.mesh is true",
  "#/allOf/1/then/properties/components/additionalProperties/properties/meshPorts/maxProperties": "meshPorts are SRV-advertised inside the app's overlay, which this app does not have - set network.mesh to true or remove them",
  "#/allOf/2/then/properties/placement/properties/targetOperators/maxItems": "an operator key names arbitrarily many nodes and cannot pin named replicas - targetOperators must be empty for pinned placement",
  "#/properties/contacts/type": "must be an object with exactly one of email or storageRef",
  "#/properties/contacts/properties/storageRef/pattern": "must be a Flux Storage link: https://storage.runonflux.io/v1/contacts/<id>",
  "#/properties/referral/pattern": "must be a referral code of 4-20 lowercase letters or digits",
  "#/$defs/mount/properties/uid/type": "must be null or an integer",
  "#/$defs/mount/properties/gid/type": "must be null or an integer",
  "#/$defs/mount/properties/mode/type": "must be null or an octal mode string such as \"0755\"",
  "#/$defs/mount/properties/mode/pattern": "must be an octal mode of 3 or 4 digits, such as \"0755\"",
  "#/$defs/mount/properties/contentSlot/type": "must be null or a slot name",
  "#/$defs/mount/properties/contentSlot/pattern": "must start with a lowercase letter or digit and use only lowercase letters, digits, '.', '_' and '-'",
};

const submissionMessages = {
  ...sharedMessages,
  "#/$defs/argvToken/pattern": "must not contain NUL or control characters - these become the process argv, and a NUL makes what is reviewed differ from what runs",
  "#/properties/contacts/not": "exactly one of email or storageRef must be non-null",
  "#/$defs/mount/allOf/2/then/required": "onUpdate requires contentSlot",
  "#/$defs/mount/allOf/2/then/properties/contentSlot/not": "onUpdate requires contentSlot",
  "#/$defs/mount/allOf/3/then/required": "atomic requires contentSlot",
  "#/$defs/mount/allOf/3/then/properties/contentSlot/not": "atomic requires contentSlot",
  "#/$defs/mount/allOf/4/then/required": "a self-watching slot (onUpdate: null) requires atomic: true",
  "#/$defs/mount/allOf/4/then/properties/atomic/const": "a self-watching slot (onUpdate: null) requires atomic: true",
  "#/$defs/mount/allOf/0/then/properties/contentRef/type": "contentRef is only valid on file-type mounts (type: \"file\")",
  "#/$defs/mount/allOf/0/then/properties/contentSlot/type": "contentSlot is only valid on file-type mounts (type: \"file\")",
  "#/$defs/mount/allOf/1/not": "contentRef and contentSlot are mutually exclusive",
  "#/$defs/mount/properties/onUpdate/oneOf/1/allOf/0/then/required": "signal is required when action is \"signal\"",
  "#/$defs/mount/properties/onUpdate/oneOf/1/allOf/1/then/not": "signal is not allowed when action is \"restart\" - restart never reads it",
  "#/$defs/haproxyHttp/properties/backendTls/oneOf/1/allOf/0/then/properties/reload/type": "reload cannot be set when backendTls.verify is \"none\" - there is no platform-managed certificate to rotate, so nothing would ever signal the app. Use null.",
  "#/properties/owner/oneOf": "must be a Bitcoin P2PKH address (1...) or an Ethereum address (0x...)",
  "#/properties/ttl/oneOf": "must be 0 or an integer in [86400, 31536000]",
  "#/properties/placement/properties/geoAllow/type": "must be null or an array of geoEntry",
  "#/properties/placement/properties/geoDeny/type": "must be null or an array of geoEntry",
  "#/properties/assignment/oneOf": "must be null (candidate/untargeted) or the name->node assignment maps (pinned)",
  "#/properties/contacts/properties/email/type": "must be null or an array",
  "#/properties/contacts/properties/storageRef/type": "must be null or a string",
  "#/properties/marketplace/oneOf": "must be null or an object",
  "#/properties/telemetry/oneOf": "must be null or a telemetry provider object",
  "#/properties/referral/type": "must be null or a referral code string (4-20 lowercase alphanumeric characters)",
  "#/$defs/reservedKeyName/not": "must not be a reserved property name",
  "#/$defs/replicaNames/*": "must be a non-empty array of unique replica names (lowercase, <=16 chars)",
  "#/$defs/component/properties/description/type": "must be null or a string",
  "#/$defs/component/properties/imageAuth/type": "must be null or a string",
  "#/$defs/component/properties/loadBalancing/type": "must be null or an object",
  "#/$defs/component/properties/shutdown/oneOf": "must be null or an object",
  "#/$defs/component/properties/preStop/oneOf": "must be null or an object",
  "#/$defs/component/properties/livenessProbe/oneOf": "must be null or an object",
  "#/$defs/component/properties/dependsOn/type": "must be null or an object",
  "#/$defs/meshPortKeyName/*": "mesh port name must be an IANA-style service label (it becomes the SRV _service token): lowercase alphanumeric and hyphens, no leading/trailing hyphen, max 15 chars",
  "#/$defs/loadBalancingEntry/properties/provider/*": "load balancer provider must be haproxy or powerdns",
  "#/$defs/loadBalancingEntry/allOf/0/then/properties/mode/*": "haproxy load balancer mode must be http or tcp",
  "#/$defs/haproxyHttp/properties/customDomains/type": "must be null or an array of DNS hostnames (lowercase, no wildcards)",
  "#/$defs/haproxyHttp/properties/stickySessions/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/healthCheck/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/timeouts/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/retries/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/backendTls/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/drain/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/customDomains/type": "must be null or an array of DNS names",
  "#/$defs/haproxyTcp/properties/stickySessions/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/healthCheck/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/probe/oneOf": "must be null or an object with send and expect strings",
  "#/$defs/haproxyTcp/properties/timeouts/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/retries/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/drain/oneOf": "must be null or an object",
  "#/$defs/powerdnsDns/properties/strategy/*": "DNS strategy must be one of: failover, roundRobin",
  "#/$defs/powerdnsDns/properties/ttl/*": "DNS ttl must be an integer between 60 and 300 seconds",
  "#/properties/dependencies/type": "must be null or an object of dependency edges keyed by app name",
  "#/$defs/dependencyEdge/allOf/0/then/required": "onRemove is required on a requires-strength edge - cascade or detach is the author's choice",
  "#/$defs/dependencyEdge/allOf/1/then/properties/onRemove/const": "a wants edge is onRemove: detach - a nice-to-have whose removal is fatal is a contradiction",
  "#/$defs/dependencyEdge/allOf/2/then/properties/onRemove/const": "a boundTo edge is onRemove: cascade - detach would leave a permanently stopped, never-reaped app",
  "#/$defs/dependencyEdge/allOf/2/then/properties/after/const": "boundTo requires after: true - a runtime-kill coupling with no ordering is almost certainly a mistake",
  "#/$defs/dependencyEdge/allOf/3/then/properties/condition/const": "condition is read only by the start gate - healthy needs after: true, or a boundTo edge, which always waits",
};

const canonicalMessages = {
  ...sharedMessages,
  "#/$defs/argvToken/pattern": "must not contain NUL or control characters - these become the process argv, and a NUL makes what is reviewed differ from what runs",
  "#/properties/contacts/not": "exactly one of email or storageRef must be non-null",
  "#/$defs/mount/allOf/2/then/required": "onUpdate requires contentSlot",
  "#/$defs/mount/allOf/2/then/properties/contentSlot/not": "onUpdate requires contentSlot",
  "#/$defs/mount/allOf/3/then/required": "atomic requires contentSlot",
  "#/$defs/mount/allOf/3/then/properties/contentSlot/not": "atomic requires contentSlot",
  "#/$defs/mount/allOf/4/then/required": "a self-watching slot (onUpdate: null) requires atomic: true",
  "#/$defs/mount/allOf/4/then/properties/atomic/const": "a self-watching slot (onUpdate: null) requires atomic: true",
  "#/$defs/mount/allOf/0/then/properties/contentRef/type": "contentRef is only valid on file-type mounts (type: \"file\")",
  "#/$defs/mount/allOf/0/then/properties/contentSlot/type": "contentSlot is only valid on file-type mounts (type: \"file\")",
  "#/$defs/mount/allOf/1/not": "contentRef and contentSlot are mutually exclusive",
  "#/$defs/mount/properties/onUpdate/oneOf/1/allOf/0/then/required": "signal is required when action is \"signal\"",
  "#/$defs/mount/properties/onUpdate/oneOf/1/allOf/1/then/not": "signal is not allowed when action is \"restart\" - restart never reads it",
  "#/$defs/haproxyHttp/properties/backendTls/oneOf/1/allOf/0/then/properties/reload/type": "reload cannot be set when backendTls.verify is \"none\" - there is no platform-managed certificate to rotate, so nothing would ever signal the app. Use null.",
  "#/properties/owner/oneOf": "must be a Bitcoin P2PKH address (1...) or an Ethereum address (0x...)",
  "#/properties/ttl/oneOf": "must be 0 or an integer in [86400, 31536000]",
  "#/properties/placement/properties/geoAllow/type": "must be null or an array of geoEntry",
  "#/properties/placement/properties/geoDeny/type": "must be null or an array of geoEntry",
  "#/properties/assignment/oneOf": "must be null (candidate/untargeted) or the name->node assignment maps (pinned)",
  "#/properties/contacts/properties/email/type": "must be null or an array",
  "#/properties/contacts/properties/storageRef/type": "must be null or a string",
  "#/properties/marketplace/oneOf": "must be null or an object",
  "#/properties/telemetry/oneOf": "must be null or a telemetry provider object",
  "#/properties/referral/type": "must be null or a referral code string (4-20 lowercase alphanumeric characters)",
  "#/$defs/reservedKeyName/not": "must not be a reserved property name",
  "#/$defs/replicaNames/*": "must be a non-empty array of unique replica names (lowercase, <=16 chars)",
  "#/$defs/component/properties/description/type": "must be null or a string",
  "#/$defs/component/properties/imageAuth/type": "must be null or a string",
  "#/$defs/component/properties/loadBalancing/type": "must be null or an object",
  "#/$defs/component/properties/shutdown/oneOf": "must be null or an object",
  "#/$defs/component/properties/preStop/oneOf": "must be null or an object",
  "#/$defs/component/properties/livenessProbe/oneOf": "must be null or an object",
  "#/$defs/component/properties/dependsOn/type": "must be null or an object",
  "#/$defs/persistentStorage/properties/sync/oneOf": "must be null or an object with mode and exclude",
  "#/$defs/meshPortKeyName/*": "mesh port name must be an IANA-style service label (it becomes the SRV _service token): lowercase alphanumeric and hyphens, no leading/trailing hyphen, max 15 chars",
  "#/$defs/loadBalancingEntry/properties/provider/*": "load balancer provider must be haproxy or powerdns",
  "#/$defs/loadBalancingEntry/allOf/0/then/properties/mode/*": "haproxy load balancer mode must be http or tcp",
  "#/$defs/haproxyHttp/properties/customDomains/type": "must be null or an array of DNS hostnames (lowercase, no wildcards)",
  "#/$defs/haproxyHttp/properties/stickySessions/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/healthCheck/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/backendTls/oneOf": "must be null or an object",
  "#/$defs/haproxyHttp/properties/drain/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/customDomains/type": "must be null or an array of DNS hostnames (lowercase, no wildcards)",
  "#/$defs/haproxyTcp/properties/stickySessions/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/healthCheck/oneOf": "must be null or an object",
  "#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/probe/oneOf": "must be null or an object with send and expect strings",
  "#/$defs/haproxyTcp/properties/drain/oneOf": "must be null or an object",
  "#/properties/dependencies/type": "must be null or an object of dependency edges keyed by app name",
  "#/$defs/dependencyEdge/allOf/0/then/properties/onRemove/const": "a wants edge is onRemove: detach - a nice-to-have whose removal is fatal is a contradiction",
  "#/$defs/dependencyEdge/allOf/1/then/properties/onRemove/const": "a boundTo edge is onRemove: cascade - detach would leave a permanently stopped, never-reaped app",
  "#/$defs/dependencyEdge/allOf/1/then/properties/after/const": "boundTo requires after: true - a runtime-kill coupling with no ordering is almost certainly a mistake",
  "#/$defs/dependencyEdge/allOf/2/then/properties/condition/const": "condition is read only by the start gate - it must be started when after is false",
};

/** @type {Record<string, Record<string,string>>} keyed by schema $id */
export const SCHEMA_MESSAGES = {
  "https://runonflux.io/schemas/app-spec/v9/submission.schema.json": submissionMessages,
  "https://runonflux.io/schemas/app-spec/v9/canonical.schema.json": canonicalMessages,
};

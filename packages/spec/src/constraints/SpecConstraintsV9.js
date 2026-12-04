import { SpecConstraintsBase } from './SpecConstraintsBase.js';
import { NodeTierV9 } from './NodeTierV9.js';
import { parseDuration } from '../duration.js';
import { utf8ByteLength } from '../bytes.js';
import { PLATFORM_VOLUME_ENTRIES } from '../platformVolumeEntries.js';
import { present } from '../present.js';

/** @import { AppComponentV9 } from '../component/AppComponentV9.js' */

/**
 * Whitespace at either end of a line, as Go's unicode.IsSpace reads it and
 * syncthing trims it. The schema's `stignorePattern` states the same class.
 */
const STIGNORE_EDGE_WHITESPACE = /^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]|[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]$/u;

/**
 * Why syncthing's glob library refuses a pattern, or null. A malformed
 * `[...]` range is the only construct it refuses: a range must close, holds
 * either a `lo-hi` pair or one or more characters, and a pair's hi is not
 * below its lo. Outside a range a backslash escapes the next character and
 * a trailing one is dropped; braces need no close. Read as the library's
 * lexer and parser read it, error for error.
 *
 * @param {string} text - the pattern after its `!` prefix
 * @returns {string|null}
 */
function globRangeError(text) {
  const runes = Array.from(text);
  let i = 0;
  while (i < runes.length) {
    if (runes[i] === '\\') { i += 2; continue; }
    if (runes[i] !== '[') { i += 1; continue; }
    i += 1;
    if (runes[i] === '!') i += 1;
    if (i >= runes.length) return 'unexpected end of input';
    let lo = null;
    let hi = null;
    let chars = '';
    if (runes[i + 1] === '-') {
      lo = present(runes[i], "a range's low character");
      i += 2;
      if (i >= runes.length) return 'unexpected end of input';
      hi = present(runes[i], "a range's high character");
      i += 1;
      if (present(hi.codePointAt(0), "the high character's code point") < present(lo.codePointAt(0), "the low character's code point")) return `hi character '${hi}' should be greater than lo '${lo}'`;
    } else {
      while (i < runes.length && runes[i] !== ']') {
        if (runes[i] === '\\') {
          if (i + 1 < runes.length) chars += runes[i + 1];
          i += 2;
        } else {
          chars += runes[i];
          i += 1;
        }
      }
    }
    if (i >= runes.length) return 'unexpected end of input';
    if (runes[i] !== ']') return 'expected close range character';
    i += 1;
    const isRange = lo !== null && hi !== null;
    if ((chars !== '') === isRange) return 'could not parse range';
  }
  return null;
}

/**
 * Validation constants for v9 specs.
 *
 * Two kinds: the limits `validateSemantics` enforces, and the published lists
 * behind a schema rule a reader outside the schema needs (banned host ports,
 * reserved mount sources, blocked domains), each held equal to the schema by
 * limitConsistency.test.js. Every other schema limit lives in the schema alone.
 *
 * Bound to FluxAppSpecV9. Changing any value requires a new SpecConstraintsV10
 * + FluxAppSpecV10 — these constants are locked into v9 signatures.
 */
export class SpecConstraintsV9 extends SpecConstraintsBase {
  /**
   * Maximum app resources allowed across all components.
   * Derived from NodeTierV9 — max(tiers) - systemReserved.
   *
   * Current value: { cpu: 14, memoryMb: 57000, diskGb: 780 }
   *
   * Used by FluxAppSpecV9.validateSemantics() per-app sum check:
   * the JSON schema enforces per-component caps; this enforces the
   * sum across all components in an app.
   * @override
   */
  static get resourceLimits() {
    return NodeTierV9.maxAppResources();
  }

  /**
   * The decimals a component's cpu may state: a thousandth of a core. The
   * schema's number keywords cannot hold a decimal step exactly, so
   * FluxAppSpecV9.validateSemantics() reads this instead.
   */
  static get cpuMaxDecimals() {
    return 3;
  }

  /**
   * The names a mount source cannot take: the volume root and its parent, and
   * every entry the platform keeps at the volume root. The schema's
   * `mountSource` refuses them, and the legacy mount grammar refuses the same
   * platform entries.
   */
  static get reservedMountSources() {
    return ['.', '..', ...PLATFORM_VOLUME_ENTRIES];
  }

  /**
   * The hostPorts an app cannot claim: FluxOS's own services and the host's
   * management ports. The schema's `hostPort` refuses them; this is the list
   * it states, for a reader outside the schema.
   * @returns {{ranges: Array<[number, number]>, individual: number[]}} each range inclusive at both ends
   */
  static get bannedPorts() {
    return {
      ranges: [[16100, 16299], [26100, 26299], [30000, 30099]],
      individual: [8384, 27017, 22, 23, 25, 3389, 5900, 5800, 161, 512, 513, 5901, 3388, 4444, 123, 53, 2375, 2376],
    };
  }

  /**
   * Premium hostPorts — the privileged/scarce numeric ranges that carry
   * a higher commodity rate than standard ports. Includes the Unix
   * privileged range (0-1023) and a small set of individually-named
   * ports that are memorable or protocol-significant.
   *
   * Used by @runonflux/flux-spec-policy for pricing tier classification and
   * free-update policy checks. NOT used for schema validation —
   * premium ports are allowed in specs, they just cost more.
   * @returns {{ranges: Array<[number, number]>, individual: number[]}} each range inclusive at both ends
   */
  static get premiumPorts() {
    return {
      ranges: [[0, 1023]],
      individual: [8080, 8081, 8443, 6667],
    };
  }

  /**
   * Check whether a hostPort is banned.
   * @param {number} port
   * @returns {boolean}
   */
  static isBannedPort(port) {
    const { ranges, individual } = this.bannedPorts;
    if (individual.includes(port)) return true;
    return ranges.some(([lo, hi]) => port >= lo && port <= hi);
  }

  /**
   * Check whether a hostPort is a premium port (privileged or scarce
   * numeric range). Premium ports carry a higher commodity rate than
   * standard ports; the distinction is used by @runonflux/flux-spec-policy at
   * pricing time. Schema validation does not reject premium ports.
   *
   * @param {number} port
   * @returns {boolean}
   */
  static isPremiumPort(port) {
    const { ranges, individual } = this.premiumPorts;
    if (individual.includes(port)) return true;
    return ranges.some(([lo, hi]) => port >= lo && port <= hi);
  }

  /**
   * Platform domain suffixes that cannot be used as customDomains.
   * Prevents domain squatting on Flux infrastructure domains.
   */
  static get blockedDomainSuffixes() {
    return ['.runonflux.io', '.runonflux.com', '.zelcore.io'];
  }

  /**
   * Check whether a domain is blocked (ends with a platform suffix).
   * @param {string} domain
   * @returns {boolean}
   */
  static isBlockedDomain(domain) {
    const lower = domain.toLowerCase();
    return this.blockedDomainSuffixes.some((suffix) => lower === suffix.slice(1) || lower.endsWith(suffix));
  }

  /**
   * Maximum app instances — mirrors the schema's `instances` maximum so the
   * derived named-replica total surfaces as a ValidationError instead of a
   * canonical-invariant failure.
   * Used by FluxAppSpecV9.validateSemantics() replica-count check.
   */
  static get maxInstances() {
    return 100;
  }

  /**
   * Maximum ports per component.
   * Used by FluxAppSpecV9.validateSemantics() port count check.
   */
  static get maxPortsPerComponent() {
    return 5;
  }

  /**
   * Maximum mesh-advertised ports (meshPorts) per component. Enforced by the
   * schemas' maxProperties on the meshPorts map; limitConsistency pins this
   * constant to that schema value so the two cannot drift. Sized like
   * maxPortsPerComponent — the surveyed cluster software needs at most two
   * (etcd's peer + client ports).
   */
  static get maxMeshPortsPerComponent() {
    return 5;
  }

  /**
   * Maximum size of a component's env vars, and of each replica's merged env
   * (bytes): the UTF-8 bytes of every name plus its value, which is what the
   * container receives as `NAME=value`. Used by
   * FluxAppSpecV9.validateSemantics() env size check.
   */
  static get maxEnvSizeBytes() {
    return 16384;
  }

  /**
   * Maximum size of a component's secret env vars (bytes), measured as
   * maxEnvSizeBytes is. Independent of it — env and secretEnvironment each get
   * their own 16 KB budget. Used by FluxAppSpecV9.validateSemantics().
   */
  static get maxSecretEnvSizeBytes() {
    return 16384;
  }

  static get maxCmdSizeBytes() {
    return 4096;
  }

  static get maxEntrypointSizeBytes() {
    return 4096;
  }

  /**
   * Maximum `instances` count when `network.mesh` is non-null. Mesh-enabled
   * apps are typically clustered workloads (Galera, etcd, Consul, Kafka);
   * synchronous clustering degrades above ~9 peers, async replica sets sit
   * at 3–10, and 20 leaves 2× headroom without making Nebula's per-mesh
   * peer table unreasonable. The general v9 `instances` ceiling of 100 is
   * the schema's hard limit; this cap is a class-side narrower bound that
   * applies only when mesh is requested.
   *
   * Used by FluxAppSpecV9.validateSemantics() mesh gate.
   */
  static get maxMeshInstances() {
    return 20;
  }

  /**
   * Maximum number of `dependencies` edges a spec may declare. Each target
   * must be co-located and same-owner (enforced by the FluxOS relationship
   * resolver), so the practical count is small — companion sidecars, a shared
   * log collector, a shared database app. 5 covers realistic topologies
   * without letting one app fan out into an unbounded local mesh. Enforced by
   * the schemas' maxProperties on the dependencies map; limitConsistency
   * pins this constant to that schema value so the two cannot drift.
   */
  static get maxDependencies() {
    return 5;
  }

  /**
   * Maximum serialized size of a v9 submission blob (bytes).
   * Measured as the UTF-8 byte length of `JSON.stringify(blob)` at the entry
   * of `FluxAppSpecV9.fromSubmission`, before any validation or withDefaults.
   *
   * Soft cap against pathological / malicious submissions that push every
   * schema field to its ceiling. The schema's per-field limits already
   * bound each field independently; this caps the aggregate to prevent a
   * single spec from bloating the permanent-message corpus that every node
   * resyncs on startup.
   *
   * Set to 2 MB. The largest schema-valid submission measures 1.52 MB, which
   * leaves room for fields a later v9.x adds. Reproduce with
   * `node packages/spec-backend/scripts/max-spec-size.mjs`, which reads every
   * limit from the live schema.
   *
   * That figure holds because `replicaOverrideBudgetAppWideBytes` bounds the
   * one v9 field whose limits multiply. A cap must sit above what the schema
   * itself permits, or it is not a backstop but a second, invisible limit.
   * Anything added to v9 that can be repeated per replica or per component
   * needs checking against that.
   *
   * An encrypted spec's wire envelope is capped by `maxEncryptedSpecBytes`.
   */
  static get maxSerializedBytes() {
    return 2 * 1024 * 1024;
  }

  /**
   * Maximum size of an ENCRYPTED v9 spec's wire envelope (bytes).
   *
   * `maxSerializedBytes` governs the cleartext document; this bounds the sealed
   * envelope every node stores and resyncs, which transport limits alone would
   * not.
   *
   * Derived rather than chosen, so it cannot drift from the cap it follows.
   * Metadata and payload are disjoint halves of a document already capped at
   * `maxSerializedBytes`, and only the payload is base64-expanded, so the
   * envelope is maximised when the payload is the whole document: 4/3 of the
   * cap. The fixed term covers the nonce, tag, algorithm and JSON punctuation.
   *
   * It lets a node refuse an oversized envelope before hashing it against its
   * attestation.
   */
  static get maxEncryptedSpecBytes() {
    return Math.ceil((SpecConstraintsV9.maxSerializedBytes * 4) / 3) + 1024;
  }

  /**
   * Maximum plaintext size of a single content blob (bytes) — the file a
   * contentRef or contentSlot mount injects. A protocol constant: the
   * uploading node enforces it before FluxDrive storage, the opening node
   * re-checks it after unsealing a submission envelope, and fetchers bound
   * their peer/FluxDrive responses by it so an oversized reply can never
   * balloon memory. Content delivery targets configs, certs, and small
   * static assets — not bulk data (that belongs in a volume).
   */
  static get maxContentBlobBytes() {
    return 2 * 1024 * 1024;
  }

  /**
   * Maximum size of the single HPKE-sealed content envelope a submission or
   * slot update carries (bytes). The envelope holds every declared blob's
   * base64 ciphertext plus the manifest, so this bounds an app's aggregate
   * declared content per version at roughly 3/4 of this value in raw bytes.
   * Enforced as the upload intake cap on both doors (registration and slot
   * update); per-blob size is re-checked against maxContentBlobBytes after
   * the envelope is opened.
   */
  static get maxContentEnvelopeBytes() {
    return 64 * 1024 * 1024;
  }

  /**
   * Duration ranges for load balancer config fields (in seconds).
   * Keys match the dot-path within the LB entry (e.g. "healthCheck.interval").
   * Used by FluxAppSpecV9.validateSemantics() LB duration validation.
   * @returns {Record<string, {min: number, max: number}>}
   */
  static get durationRanges() {
    return {
      'healthCheck.interval': { min: 2, max: 30 },
      'healthCheck.timeout':  { min: 1, max: 10 },
      'timeouts.connect':     { min: 1, max: 30 },
      'timeouts.server':      { min: 5, max: 300 },
      'timeouts.httpRequest': { min: 3, max: 30 },
      'timeouts.tunnel':      { min: 60, max: 86400 },
      'stickySessions.maxIdle':  { min: 300, max: 86400 },
      'stickySessions.maxLife':  { min: 1800, max: 604800 },
      'stickySessions.expire':   { min: 60, max: 86400 },
    };
  }

  /**
   * Validate a duration string against a named range from durationRanges.
   * @param {string} rangeName - Key in durationRanges (e.g. "healthCheck.interval")
   * @param {string} value - Duration string (e.g. "5s", "30m")
   * @returns {{ valid: boolean, seconds?: number, min?: number, max?: number }}
   */
  static validateDuration(rangeName, value) {
    const range = this.durationRanges[rangeName];
    if (!range) return { valid: true };
    const seconds = parseDuration(value);
    if (seconds < range.min || seconds > range.max) {
      return { valid: false, seconds, min: range.min, max: range.max };
    }
    return { valid: true, seconds };
  }

  /**
   * Validate an `expectedStatus` range.
   *
   * The schema pattern bounds the shape (`NNN` or `NNN-NNN`, first digit 1-5) but cannot
   * express that a range runs upwards. haproxy parses the value itself and rejects the
   * WHOLE configuration file with "invalid range of status codes" when the low bound
   * exceeds the high one — verified against haproxy 2.9. On a director that config holds
   * every app, so one spec with `500-200` stops routing updates for all of them. It has
   * to be refused at submission.
   *
   * @param {string} value - e.g. "200-399"
   * @returns {{ valid: boolean, from?: number, to?: number }}
   */
  static validateStatusRange(value) {
    const match = /^(\d{3})(?:-(\d{3}))?$/.exec(value || '');
    if (!match) return { valid: true }; // shape is the schema's job
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from > to) return { valid: false, from, to };
    return { valid: true, from, to };
  }

  /**
   * Maximum sum of all components' graceful-shutdown budgets in an app
   * (seconds). 21600s = 6 hours.
   *
   * The JSON schema bounds each field per component (drain 120-1800,
   * preStop 1-600, gracefulTimeout 1-21600). A single component with
   * `gracefulTimeout: 21600` consumes the full app-wide budget, which
   * is the design intent for customer databases needing hours of clean
   * shutdown time.
   *
   * This constant bounds the SUM across all components in an app so a
   * multi-component app cannot exceed the node's shutdown window. The node
   * bounds the shutdown window at runtime, independently of this check.
   *
   * Used by FluxAppSpecV9.validateSemantics() app-wide budget check.
   */
  static get shutdownBudgetAppWideS() {
    return 21600;
  }

  /**
   * Maximum total serialized size of every `replicaOverrides` map in an app
   * (bytes). 256 KB.
   *
   * This is the one field in v9 whose limits multiply: overrides are bounded
   * per replica (the effective env budget) and again per component (100
   * replicas), so a maxed-out app would carry 10 x 100 of them, far past
   * `maxSerializedBytes`. An override is a sparse delta over its component —
   * the schema admits only `ports.<name>.hostPort` and `env.<key>` — so the
   * app-wide budget is sized for deltas: non-override content tops out at
   * ~1.26 MB, and 256 KB of overrides puts the worst case near 1.5 MB, under
   * the cap. Across the maximum 1000 overrides that is ~256 bytes each, which
   * a real delta (a shard index, a peer address, a host port) fits.
   *
   * Used by FluxAppSpecV9.validateSemantics() app-wide budget check.
   */
  static get replicaOverrideBudgetAppWideBytes() {
    return 256 * 1024;
  }

  /**
   * Serialized bytes one component's `replicaOverrides` map contributes to the
   * app-wide budget. Measured the same way `maxSerializedBytes` measures a
   * submission — `utf8ByteLength(JSON.stringify(...))` — so the two figures are
   * directly comparable and a spec cannot pass one by being measured in units
   * the other does not use.
   *
   * @param {AppComponentV9} component - v9 component
   * @returns {number} bytes
   */
  static componentReplicaOverrideBytes(component) {
    const overrides = component.replicaOverrides;
    if (!overrides || Object.keys(overrides).length === 0) return 0;
    // Measured on the overrides' own form: an object's state is not its own
    // enumerable keys, so JSON.stringify of the objects measures nothing.
    const forms = Object.fromEntries(Object.entries(overrides).map(([name, override]) => [name, override.toCanonical()]));
    return utf8ByteLength(JSON.stringify(forms));
  }

  /**
   * Reserved syncthing internal path segments. Customers cannot reference
   * any of these as a path segment in `persistentStorage.sync.exclude`
   * patterns — doing so could let a malicious spec mark syncthing's own
   * state-tracking files for deletion (`(?d).stfolder`) or otherwise
   * interfere with replication on the Flux node.
   *
   * Comparison is case-sensitive (all Flux nodes are Linux; `.STFOLDER`
   * is genuinely a different file from `.stfolder` and is allowed).
   *
   * Used by validateStignorePattern.
   */
  static get reservedSyncthingPaths() {
    return ['.stfolder', '.stignore', '.stversions', '.sttmp'];
  }

  /**
   * The verdict on one `sync.exclude` entry: whether it is a line syncthing
   * will read as the pattern the owner wrote.
   *
   * The exclude array is written verbatim into the `.stignore` file the
   * node's syncthing daemon parses, so every entry is owner-controlled input
   * to our own daemon. An entry is refused when:
   *
   *  - it starts or ends with whitespace, which syncthing trims before it
   *    reads the line, so the line the daemon sees is not the line stated;
   *  - it is a `#include` or `#escape` directive, with or without a leading
   *    `!`: `#include` makes the daemon read a file as patterns, `#escape`
   *    rejects the whole file when it follows a pattern;
   *  - it carries a `(?X)` flag prefix, `(?d)` deleting on the receiving side
   *    and `(?i)` folding case; refused as a class so a flag syncthing adds
   *    later is refused too;
   *  - it is only a `!`, which syncthing rejects as a missing pattern;
   *  - a path segment is `..`, or names a syncthing state entry
   *    (`.stfolder`, `.stignore`, `.stversions`, `.sttmp`);
   *  - its `[...]` range is one syncthing's glob library cannot parse, which
   *    rejects the whole file. A line starting with `//` is a comment to
   *    syncthing and never reaches that parser.
   *
   * The schema's `stignorePattern` holds every rule but the range grammar,
   * so every node refuses those at the door; `FluxAppSpecV9.validateSemantics`
   * runs this on every entry the schema accepts. Length, control characters
   * and the blank line are the schema's alone.
   *
   * @param {string} pattern - one entry from sync.exclude
   * @returns {{valid: true}|{valid: false, error: string}}
   */
  static validateStignorePattern(pattern) {
    // consensus: exclude-no-edge-whitespace
    if (STIGNORE_EDGE_WHITESPACE.test(pattern)) {
      return {
        valid: false,
        error: 'Pattern starts or ends with whitespace, which syncthing trims',
      };
    }

    let body = pattern;
    if (body.startsWith('!')) body = body.slice(1);
    if (body.startsWith('#include') || body.startsWith('#escape')) {
      return {
        valid: false,
        error: 'Directives #include and #escape are not allowed in stignore exclude patterns',
      };
    }
    if (body.startsWith('(?')) {
      return {
        valid: false,
        error: 'Pattern flags like (?d), (?i) are not allowed in stignore exclude patterns',
      };
    }
    // consensus: exclude-no-bare-negation
    if (body === '') {
      return { valid: false, error: 'Pattern is only a negation with nothing after it' };
    }

    // Linux path separator. All Flux nodes are Linux; no Windows backslash
    // handling needed.
    const segments = body.split('/');
    if (segments.includes('..')) {
      return {
        valid: false,
        error: 'Pattern contains parent-directory traversal segment ".."',
      };
    }
    for (const seg of segments) {
      if (this.reservedSyncthingPaths.includes(seg)) {
        return {
          valid: false,
          error: `Pattern references reserved syncthing internal "${seg}"`,
        };
      }
    }

    // consensus: exclude-no-range-grammar
    const rangeError = pattern.startsWith('//') ? null : globRangeError(body);
    if (rangeError !== null) {
      return { valid: false, error: `Pattern is not a glob syncthing can parse: ${rangeError}` };
    }

    return { valid: true };
  }

  /**
   * Compute the total graceful-shutdown budget for a single component
   * as the sum of drain + preStop + gracefulTimeout.
   *
   * preStop.timeout and shutdown.gracefulTimeout are SEQUENTIAL budgets —
   * the preStop hook runs to completion before the stop signal is sent.
   * This is unlike Kubernetes, where preStop is nested inside
   * terminationGracePeriodSeconds; in Flux each stage has its own
   * independent budget, and this helper sums them.
   *
   * Used by FluxAppSpecV9.validateSemantics() to enforce the app-wide
   * sum ≤ shutdownBudgetAppWideS rule.
   *
   * @param {AppComponentV9} component - v9 component
   * @returns {number} seconds
   */
  static componentShutdownBudget(component) {
    const drainTimeouts = [];
    const lb = component.loadBalancing || {};
    for (const portName of Object.keys(lb)) {
      const entry = lb[portName];
      const drain = entry && typeof entry === 'object' ? entry.drain : null;
      if (drain && typeof drain.timeout === 'number') {
        drainTimeouts.push(drain.timeout);
      }
    }
    const drain = drainTimeouts.length ? Math.max(...drainTimeouts) : 0;
    const preStop = component.preStop?.timeout ?? 0;
    const graceful = component.shutdown?.gracefulTimeout ?? 10;
    return drain + preStop + graceful;
  }
}

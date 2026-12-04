import { TelemetryProvider } from './TelemetryProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';

/** @import { OtlpEntry } from './types.js' */
/** @import { OtlpTelemetryFields } from './types.js' */

/**
 * OTLP telemetry provider — route via the customer's own observability agent.
 *
 * The node emits OTLP/HTTP to an observability agent the customer declares as
 * an ordinary component of this spec (`component`), listening on `port` inside
 * its container on the app's Docker network. The node carries no backend
 * credentials under this provider — the agent holds them (in its
 * own environment) and makes the single outbound flow to the backend.
 *
 * Carries no secret, so it does not force an encrypted spec
 * (`carriesCredentials` → false). Placement is still Arcane-only — the
 * collector daemon exists only there (see ARCANE_REQUIRING_FIELDS in
 * FluxAppSpecV9).
 *
 * Routing:
 * - `app` absent: the collector is a component of THIS spec, and `component`
 *   must name it (cross-field check in FluxAppSpecV9.validateSemantics).
 * - `app` present: the collector lives in that dependency app (`app` must be
 *   the target of a network: true dependencies edge — checked statelessly);
 *   `component` then refers to the target app's component, which only FluxOS
 *   can resolve (like the edges' own owner/co-location rules).
 *
 * `components` selects which of THIS spec's components ship telemetry
 * (each must name a declared component). Absent means the default send
 * set: every component EXCEPT a same-app collector — a collector ingesting
 * its own log stream can feedback-amplify. An explicit list overrides the
 * default completely and may include the collector deliberately.
 *
 * Both fields are presence-optional: absence is itself the meaning, so
 * canonical does not materialize them and serialize omits them when unset.
 *
 * Schema branch: `$defs/telemetryOtlp` in
 * v9/{submission,canonical}.schema.js.
 *
 * @extends {TelemetryProvider<OtlpTelemetryFields>}
 */
export class OtlpTelemetry extends TelemetryProvider {
  /**
   * Default values for the OTLP entry. Single source of truth — both
   * `fillDefaults` and `serialize` consume this. Deeply frozen, allocated
   * once at module load.
   *
   * `port` is a tunable (materialized to 4318, the standard OTLP/HTTP
   * receiver port). `component` has no default — it is required when
   * telemetry is populated.
   * @type {Readonly<{ port: number; }>}
   */
  static DEFAULTS = deepFreeze({
    port: 4318,
  });

  // ── OTLP-specific field getters ──────────────────────────────────────

  /**
   * Name of the component hosting the OTLP receiver — in this spec when
   * `app` is absent, in the linked app when it is present.
   * @returns {string}
   */
  get component() { return this._field('component'); }

  /**
   * Name of the dependency app hosting the collector (the target of a
   * network: true dependencies edge). Absent (the common case) means the
   * collector is a component of this spec.
   * @returns {string|undefined}
   */
  get app() { return this._field('app'); }

  /**
   * Which of this spec's components ship telemetry. Absent means the
   * default send set (all components minus a same-app collector).
   * @returns {string[]|undefined}
   */
  get components() { return this._field('components'); }

  /**
   * In-container port of the agent's OTLP/HTTP receiver.
   * @returns {number}
   */
  get port() { return this._field('port'); }

  // ── Variant traits ───────────────────────────────────────────────────

  /**
   * No secret rides this variant — the agent component owns its backend
   * credentials.
   * @returns {boolean}
   * @override
   */
  get carriesCredentials() { return false; }

  // ── Defaults ─────────────────────────────────────────────────────────

  /**
   * Fill defaults for a sparse OTLP entry. `port` is materialized to 4318
   * when unset; `component` is left as-is (required, no default).
   *
   * @param {OtlpEntry} entry
   * @returns {OtlpEntry}
   * @override
   */
  static fillDefaults(entry) {
    const d = OtlpTelemetry.DEFAULTS;
    /** @type {OtlpEntry} */
    const filled = { ...entry };
    if (filled.port === undefined) filled.port = d.port;
    return filled;
  }

  // ── Sparse serialization ────────────────────────────────────────────

  /**
   * Returns the sparse plain object — `port` is omitted when equal to its
   * default; `app` and `components` are presence-optional and emitted only
   * when set. `provider` and `component` are always emitted (the
   * discriminator and the required receiver reference).
   *
   * @returns {OtlpEntry}
   * @override
   */
  serialize() {
    const d = OtlpTelemetry.DEFAULTS;
    /** @type {OtlpEntry} */
    const out = {
      provider: this._field('provider'),
      component: this._field('component'),
    };
    if (this.app !== undefined) out.app = this.app;
    if (this.components !== undefined) out.components = [...this.components];
    if (!deepEqual(this.port, d.port)) out.port = this.port;
    return out;
  }
}

TelemetryProvider.registerVariant('otlp', OtlpTelemetry);

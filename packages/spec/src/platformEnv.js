/**
 * Platform environment — the runtime facts the platform provides to an app
 * container, delivered two ways from one vocabulary:
 *
 *   - injected: each resolved variable is appended to the container env after
 *     the user's own entries (docker's last-duplicate-wins makes the platform
 *     value authoritative).
 *   - templated: a user env VALUE may reference a variable as `${FLUX_X}`,
 *     substituted at container create. This is how a fixed-contract image —
 *     which reads its own documented variable name and cannot be taught a new
 *     one — receives a platform value (e.g. the effective host port a replica
 *     must advertise).
 *
 * This module is the single source of that vocabulary: the token grammar, the
 * resolvable-name set per component (validateSemantics rejects references that
 * cannot resolve), and the substitution. The runtime imports these same
 * definitions, so validation and substitution cannot drift.
 */

/**
 * A regex matching `${FLUX_*}` references in an env value — a NEW one each call.
 *
 * `matchAll` requires the global flag, and a global regex carries `lastIndex`:
 * state that lives on the object and outlives the call. A single exported
 * instance is therefore shared mutable state with a public setter, and one
 * consumer's `.test()` leaves it non-zero:
 *
 *     clean matchAll: [ 'FLUX_APP_NAME' ]
 *     after .test(): true   lastIndex now: 23
 *     dirty matchAll: []
 *
 * The next scan starts mid-string and finds nothing, so a declared substitution
 * silently does not happen. It alternates, too — the failing `.test()` resets
 * `lastIndex` to 0, so the call after that works again.
 *
 * A factory rather than a fix to the flag: dropping `/g` would break `matchAll`,
 * and no amount of care at the call sites removes the hazard from an exported
 * mutable object. Each caller gets its own, and there is nothing to dirty.
 *
 * @returns {RegExp}
 */
export const platformEnvTokenRe = () => /\$\{(FLUX_[A-Za-z0-9_]+)\}/g;

/**
 * The platform variable names resolvable for a component: the static names,
 * `FLUX_REPLICA` when the app uses named-replica placement, and
 * `FLUX_PORT_<name>` for each port the owner named (carrying its effective
 * hostPort).
 *
 * @param {{namedPorts?: Record<string, unknown>|null|undefined}} component - a component view exposing `namedPorts`
 * @param {object} [opts]
 * @param {boolean} [opts.namedReplica] - whether the app declares named replicas
 * @returns {Set<string>}
 */
export function platformEnvNames(component, { namedReplica = false } = {}) {
  const names = new Set(['FLUX_APP_NAME', 'FLUX_NODE_HOST_IP']);
  if (namedReplica) names.add('FLUX_REPLICA');
  for (const portName of Object.keys(component.namedPorts || {})) {
    names.add(`FLUX_PORT_${portName}`);
  }
  return names;
}

/**
 * Substitute `${FLUX_*}` references in an env entry against a resolved
 * platform map. A reference with no entry stays verbatim — fail-visible in
 * the container — rather than silently emptying.
 *
 * @param {string} entry - an env entry or value
 * @param {Record<string, string>} platformEnv - resolved variable map
 * @returns {string}
 */
export function substitutePlatformEnv(entry, platformEnv) {
  return entry.replace(platformEnvTokenRe(), (token, name) => (
    Object.hasOwn(platformEnv, name) ? String(platformEnv[name]) : token
  ));
}

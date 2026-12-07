import { hasOwnKey } from '@runonflux/flux-spec/internal';
/**
 * The label schema stamped on the containers FluxOS runs.
 *
 * A container's name packs identity into one string that has to be parsed back
 * apart to answer "which app and component is this?". Labels carry the same
 * facts written down plainly, so a reader looks one up instead of unpicking a
 * name.
 *
 * Every label key is spelled here and nowhere else, reached by every reader
 * through this module. A key spelled out
 * at each end drifts silently: a reader asking for a key nobody writes gets
 * nothing back and concludes the container is not ours, which reads as "no apps
 * to drain" rather than as an error.
 *
 * The identity keys `identityLabels` stamps are on every app container, so their
 * absence means "not one of ours". Every other key is stamped only where it
 * applies, and its absence means nothing more.
 *
 * A container's labels are fixed when it is created, so a label carries only
 * what holds for the container's whole life. An app's owner is not that: a sale
 * changes it and restarts nothing. A reader that needs the owner takes the
 * IDENTITY and asks the app's record who owns that identity.
 *
 * Reverse-DNS of the company domain.
 */
export const LABEL_NAMESPACE = 'io.runonflux';

export const LABEL_KEYS = Object.freeze({
  /** App name. For flat (v1-v3) specs this equals COMPONENT. */
  APP: 'io.runonflux.app',
  /** Component name, exact. */
  COMPONENT: 'io.runonflux.component',
  /**
   * The bare `compName_appName` (or bare `appName` for flat specs). The exact
   * join key against a DeploymentSpec, and by its PRESENCE the authoritative
   * "this container is ours" marker — no separate managed flag.
   */
  IDENTIFIER: 'io.runonflux.identifier',
  /**
   * The app's identity: what its network is named from, and the middle
   * segment of IDENTIFIER. The app name where none was minted. Stamped so a
   * reader never takes the identifier apart to find it.
   */
  IDENTITY: 'io.runonflux.identity',
  /** The named replica this container is, absent for a loose instance. */
  REPLICA: 'io.runonflux.replica',
  /**
   * Which app INSTANCE this is, as opposed to which name it currently answers
   * to. A name is a lease: it expires and can be taken by someone else, and
   * every physical artifact keyed on it — volume directory, syncthing folder,
   * port reservation — outlives that handover. An instance identifier does not
   * repeat, so leftovers of a previous holder never match a new one.
   *
   * Empty where no instance identifier has been minted; every reader handles
   * it being absent.
   */
  UUID: 'io.runonflux.uuid',

  /**
   * How long each stage of a graceful stop may take, in seconds. Stamped on the
   * container because the daemon that performs the stop reads them off the
   * container itself — it holds no spec and cannot ask FluxOS while the node is
   * going down, which is exactly when it needs them.
   */
  DRAIN_SECONDS: 'io.runonflux.shutdown.drain-s',
  PRESTOP_SECONDS: 'io.runonflux.shutdown.prestop-s',
  GRACEFUL_SECONDS: 'io.runonflux.shutdown.graceful-s',

  /**
   * Whether this container may use spare cores beyond its allocation, and how
   * many. Read back whenever a container starts — including recovery paths — so
   * the burst is reapplied without every caller having to know about it.
   */
  BURST_ELIGIBLE: 'io.runonflux.burst.eligible',
  BURST_CORES: 'io.runonflux.burst.cores',

  /** The app a Flux-managed docker NETWORK belongs to. */
  APP_NETWORK: 'io.runonflux.app-network',

  /** The playground session a container belongs to. */
  PLAYGROUND_SESSION: 'io.runonflux.playground',

  /**
   * What a container FluxOS runs for its own work is for (`fileop`). Such a
   * container is unnamed and carries no IDENTIFIER, so this is the only thing
   * that tells it from a stranger's.
   */
  ROLE: 'io.runonflux.role',
});

/**
 * A second spelling `readLabel` accepts for a key, because a container keeps
 * its labels until it is recreated. A reader that missed one would stop
 * reapplying a container's CPU burst, or stop a file operation mid-copy as a
 * stranger's container.
 *
 * An entry goes once no running container can carry it.
 */
export const LEGACY_LABEL_KEYS = Object.freeze({
  [LABEL_KEYS.BURST_ELIGIBLE]: 'flux.burst.eligible',
  [LABEL_KEYS.BURST_CORES]: 'flux.burst.cores',
  [LABEL_KEYS.ROLE]: 'runonflux.role',
});

/**
 * A label's value, under its key or the key's LEGACY_LABEL_KEYS spelling.
 *
 * @param {?Readonly<Record<string, string>>|undefined} labels - a container's labels
 * @param {import('./types.js').LabelKey} key - one of LABEL_KEYS
 * @returns {string|undefined}
 */
export function readLabel(labels, key) {
  if (!labels) return undefined;
  const current = labels[key];
  if (current !== undefined) return current;
  const legacy = hasOwnKey(LEGACY_LABEL_KEYS, key) ? LEGACY_LABEL_KEYS[key] : undefined;
  return legacy ? labels[legacy] : undefined;
}

/**
 * The identity labels for one resolved component.
 *
 * Values are String()-coerced because the Docker Engine rejects non-string
 * label values, and a number reaching here would otherwise fail at container
 * create rather than at the call.
 *
 * The app and component are stamped as their own labels, so no reader ever has
 * to take an identifier apart — which is why there is no spec version here.
 * Telling a flat (v1-v3) identifier from a compose one only ever mattered to
 * something splitting the string.
 *
 * @param {Pick<import('./DeploymentComponent.js').DeploymentComponent, 'appName'|'name'|'identifier'|'identity'|'replica'>} component - a DeploymentComponent
 * @param {object} [provenance]
 * @param {?string} [provenance.uuid] - the app instance identifier, when one exists
 * @returns {Record<string, string>}
 */
export function identityLabels(component, { uuid } = {}) {
  /** @type {Record<string, string>} */
  const labels = {
    [LABEL_KEYS.APP]: String(component.appName),
    [LABEL_KEYS.COMPONENT]: String(component.name),
    [LABEL_KEYS.IDENTIFIER]: String(component.identifier),
    [LABEL_KEYS.IDENTITY]: String(component.identity ?? component.appName),
    [LABEL_KEYS.UUID]: String(uuid ?? ''),
  };
  // Absent rather than empty: a loose instance HAS no replica, and a reader
  // asking "which replica is this" must be able to tell that from "the empty
  // one". The other keys are always meaningful, so they are always present.
  if (component.replica != null) {
    labels[LABEL_KEYS.REPLICA] = String(component.replica);
  }
  return labels;
}

/**
 * The shutdown budget labels for one resolved component: how long each stage of
 * a graceful stop may take.
 *
 * The caller decides whether to stamp these at all — an app declaring no
 * graceful feature stops on the daemon's defaults, which equal these values for
 * such a component anyway, so stamping them is a statement of intent rather
 * than a change in behaviour.
 *
 * @param {Pick<import('./DeploymentComponent.js').DeploymentComponent, 'preStop'|'shutdown'>} component - a DeploymentComponent
 * @param {number} drainSeconds - longest drain across the component's load-balanced ports
 * @returns {Record<string, string>}
 */
export function shutdownBudgetLabels(component, drainSeconds) {
  return {
    [LABEL_KEYS.DRAIN_SECONDS]: String(drainSeconds),
    [LABEL_KEYS.PRESTOP_SECONDS]: String(component.preStop ? component.preStop.timeout : 0),
    [LABEL_KEYS.GRACEFUL_SECONDS]: String(
      component.shutdown ? component.shutdown.gracefulTimeout : 10,
    ),
  };
}

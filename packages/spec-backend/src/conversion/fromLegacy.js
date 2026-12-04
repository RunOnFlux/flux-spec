import { FluxAppSpecV9, NodeTierV9 } from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';
import { parseContainerData } from './containerData.js';
import { convertGeolocation } from './geolocation.js';
import { customDomainsFromLegacy } from './domains.js';

/** @import { AppComponentV9Wire } from '@runonflux/flux-spec' */
/** @import { V9Submission } from '@runonflux/flux-spec' */
/** @import { UnresolvedRegion } from '@runonflux/flux-spec' */
/** @import { ParsedPersistentStorage } from './types.js' */

/**
 * A component of a v1-v8 spec.
 * @typedef {import('../component/AppComponentFlat.js').AppComponentFlat
 *   | import('../component/AppComponentV4.js').AppComponentV4
 *   | import('../component/AppComponentV7.js').AppComponentV7
 *   | import('../component/AppComponentV8.js').AppComponentV8} LegacyComponent
 */

/**
 * A readable v1-v8 spec: a legacy class instance, or an OpenedSpec holding one.
 * Each field a version does not state reads undefined.
 * @typedef {import('@runonflux/flux-spec').FluxAppSpecBase & {
 *   components: Record<string, LegacyComponent>,
 *   nodes?: string[], geolocation?: string[], contacts?: string[],
 *   staticip?: boolean, datacenter?: boolean, expire?: number|null,
 *   activation?: import('@runonflux/flux-spec').V9Activation|null}} LegacySpec
 */

/**
 * A v9 document drafted from a legacy spec: a submission, but without contacts when
 * the legacy spec has none usable, so the owner adds them before signing.
 * @typedef {Omit<V9Submission, 'contacts'> & Partial<Pick<V9Submission, 'contacts'>>} V9Draft
 */

/**
 * v9 keys both components and dependency targets by this name rule.
 * @param {string} name
 * @returns {string}
 */
function toV9Name(name) {
  return String(name).toLowerCase()
    .replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
}

/** v9 `dependencies` maxProperties. Most on chain is 2. */
const MAX_V9_DEPENDENCIES = 5;

/**
 * Convert a v1-v8 spec to a v9 document: the body of the v1-v8 upgrade
 * (upgradeToV9.js), reached through `upgradeDraft()`.
 *
 * @param {LegacySpec} oldSpec - a readable v1-v8 spec: a legacy class instance, or an OpenedSpec holding one
 * @param {{ confirmationHeight?: number|undefined }} options - confirmationHeight: blockchain height when this spec was last confirmed (needed for TTL conversion)
 * @returns {{ spec: V9Draft, warnings: string[], unresolvedRegions: UnresolvedRegion[] }}
 *   v9 canonical spec blob, warnings, and any region name the vocabulary could
 *   not spell. An unresolved region is ABSENT from the returned placement — it
 *   is never widened to its country — so a caller that ignores
 *   `unresolvedRegions` would hand the owner a draft to sign that quietly drops
 *   a pin they are still paying for. Treat a non-empty list as "this draft is
 *   not complete yet", the same way a missing required field is treated.
 * @throws {Error} on hard failures (v7 secrets, unresolvable storage refs)
 */
export function fromLegacy(oldSpec, options = {}) {
  const version = oldSpec.version;
  if (version >= 9) {
    throw new Error(`fromLegacy() only converts v1-v8 specs, got v${version}`);
  }

  /** @type {string[]} */
  const warnings = [];

  /** @type {UnresolvedRegion[]} */
  const unresolvedRegions = [];

  // ── Hard failure checks ──────────────────────────────────────────────

  // v7 with non-empty secrets cannot be auto-converted
  if (version === 7) {
    for (const comp of Object.values(oldSpec.components)) {
      /** @type {string|undefined} */
      const rawSecrets = comp._field('_secrets');
      if (rawSecrets && rawSecrets !== '') {
        throw new Error(
          'v7 apps with encrypted secrets cannot be auto-converted. Manual re-registration required.',
        );
      }
    }
  }

  // ── Nodes warning ────────────────────────────────────────────────────

  if (version >= 7) {
    const nodes = oldSpec.nodes;
    if (nodes && nodes.length > 0) {
      warnings.push(
        `Node whitelist [${nodes.map((n) => `'${n}'`).join(', ')}] removed. Use geolocation for placement preferences.`,
      );
    }
  }

  // ── Build component names list (for cross-component mount resolution) ──
  // v9 component names follow the app-name rule: lowercase alphanumeric with
  // internal hyphens. Legacy names may carry uppercase, '_' or '.'; lowercase
  // them and replace any disallowed char with '-', warning on each transform.

  const componentEntries = Object.entries(oldSpec.components);
  const v9Names = componentEntries.map(([name]) => {
    const lower = name.toLowerCase();
    if (lower !== name) {
      warnings.push(
        `${name}: component name lowercased to "${lower}" (v9 requires lowercase)`,
      );
    }
    const sanitized = toV9Name(lower);
    if (sanitized !== lower) {
      warnings.push(
        `${lower}: component name sanitized to "${sanitized}" (v9 allows lowercase alphanumeric and internal hyphens only)`,
      );
    }
    return sanitized;
  });

  // Two names that sanitize to one are refused rather than renamed: mounts and
  // the loadBalancing map refer to components by name, so a rename would change
  // what they point at, and only the owner knows which container is which.
  //
  // Keyed on the SANITIZED name, not the lowercased one: the character
  // replacement collides too, so `web_1` and `web.1` both arrive as `web-1`.
  /** @type {Map<string, string>} */
  const byV9Name = new Map();
  for (const [i, v9Name] of v9Names.entries()) {
    // v9Names maps componentEntries one to one.
    const [legacyName] = /** @type {[string, LegacyComponent]} */ (componentEntries[i]);
    const taken = byV9Name.get(v9Name);
    if (taken !== undefined) {
      throw new Error(
        `Components "${taken}" and "${legacyName}" both become "${v9Name}" in v9, `
        + 'which keys components by name. Rename one before converting.',
      );
    }
    byV9Name.set(v9Name, legacyName);
  }

  // ── Convert each component ───────────────────────────────────────────

  // A component whose name changes continues the legacy one by renamedFrom, so
  // the update keeps its container and its data.
  /** @type {Record<string, AppComponentV9Wire>} */
  const components = {};
  for (const [i, [legacyName, comp]] of componentEntries.entries()) {
    // v9Names maps componentEntries one to one.
    const v9Name = /** @type {string} */ (v9Names[i]);
    const converted = convertComponent(v9Name, comp, v9Names);
    if (v9Name !== legacyName) {
      converted.component.renamedFrom = legacyName;
      warnings.push(`${legacyName}: continued as "${v9Name}" by renamedFrom "${legacyName}", keeping its data`);
    }
    components[v9Name] = converted.component;
    warnings.push(...converted.warnings);
  }

  // ── Convert spec-level fields ────────────────────────────────────────

  // Placement — geolocation
  /** @type {import('@runonflux/flux-spec').GeoEntry[]|null} */
  let geoAllow = null;
  /** @type {import('@runonflux/flux-spec').GeoEntry[]|null} */
  let geoDeny = null;
  if (version >= 5) {
    // The getter, not `_field`, so an OpenedSpec converts directly: it
    // delegates the public surface and withholds the internals. Components are
    // still read through `_field`: their legacy raw values (`_hdd`, `_ports`,
    // `_secrets`) have no public equivalent, and components pass through the
    // wrapper unchanged.
    const rawGeo = oldSpec.geolocation || [];
    if (rawGeo.length > 0) {
      const geoResult = convertGeolocation(rawGeo);
      geoAllow = geoResult.geoAllow;
      geoDeny = geoResult.geoDeny;
      warnings.push(...geoResult.warnings);
      // Reported, not thrown, and not widened either. Convert is a draft
      // generator: a gap the owner can fix comes back ON the draft for them to
      // complete, and this is one of those — they are the only party who knows
      // which region they meant. What it must not do is convert the pin to the
      // whole country, because the draft is what gets signed and by then the
      // spec would no longer disagree with the warning attached to it. So the
      // entry is absent from the draft and named here, and the caller is
      // expected to refuse to call the draft complete until it is resolved.
      unresolvedRegions.push(...geoResult.unresolved);
    }
  }

  // Contacts
  /** @type {V9Draft['contacts']|null} */
  let contacts = null;
  if (version >= 5) {
    const rawContacts = oldSpec.contacts || [];
    if (rawContacts.length > 0) {
      const result = convertContacts(rawContacts);
      contacts = result.contacts;
      if (result.malformedStorageRef) {
        warnings.push(
          `contacts: malformed F_S_CONTACTS entry "${result.malformedStorageRef}" — dropped. Add valid contacts before signing.`,
        );
      }
      if (result.droppedEmails && result.droppedEmails.length > 0) {
        warnings.push(
          `contacts: dropped ${result.droppedEmails.length} malformed email(s): ${result.droppedEmails.map((e) => `"${e}"`).join(', ')}`,
        );
      }
    }
  }
  if (contacts === null) {
    warnings.push(
      'contacts: legacy spec has no usable contacts; contacts is required in v9. Add contacts before signing.',
    );
  }

  // The legacy term in seconds, clamped to v9's valid range (86400–31536000).
  // Legacy "1 year" expires slightly exceed v9's clean 365-day definition.
  const rawTtl = termSecondsOf(oldSpec, options.confirmationHeight);
  const MAX_TTL = 31536000; // 1 year — must match v9 schema
  const MIN_TTL = 86400;    // 1 day — must match v9 schema
  let ttl = rawTtl;
  if (rawTtl > MAX_TTL) {
    warnings.push(
      `ttl: legacy expire of ${oldSpec.expire} blocks converts to ${rawTtl}s (${(rawTtl / 86400).toFixed(1)} days); clamped to ${MAX_TTL}s (365 days)`,
    );
    ttl = MAX_TTL;
  } else if (rawTtl !== 0 && rawTtl < MIN_TTL) {
    warnings.push(
      `ttl: legacy expire of ${oldSpec.expire} blocks converts to ${rawTtl}s (under 1 day); clamped to ${MIN_TTL}s (1 day)`,
    );
    ttl = MIN_TTL;
  }

  // App name — v9 requires lowercase
  let appName = oldSpec.name;
  const lowerName = appName.toLowerCase();
  if (lowerName !== appName) {
    warnings.push(
      `app name "${appName}" lowercased to "${lowerName}" (v9 requires lowercase)`,
    );
    appName = lowerName;
  }

  /** @type {V9Draft} */
  const v9Spec = {
    version: 9,
    name: appName,
    description: oldSpec.description,
    owner: oldSpec.owner,
    components,
    instances: oldSpec.instances,
    ttl,
  };

  // Placement — only include if non-default values exist
  const staticIp = oldSpec.staticip || false;
  const dataCenter = oldSpec.datacenter || false;
  if (staticIp || dataCenter || geoAllow || geoDeny) {
    /** @type {Partial<import('@runonflux/flux-spec').PlacementData>} */
    const placement = {};
    if (staticIp) placement.staticIp = true;
    if (dataCenter) placement.dataCenter = true;
    if (geoAllow) placement.geoAllow = geoAllow;
    if (geoDeny) placement.geoDeny = geoDeny;
    v9Spec.placement = placement;
  }

  // contacts is required in v9. Only include the field when we have real
  // data — when omitted, the submission schema reports "Required" cleanly,
  // signalling that the user must add contacts before signing.
  if (contacts !== null) {
    v9Spec.contacts = contacts;
  }

  // ── The three settings v8 keeps in free text ─────────────────────────
  //
  // v8 has no fields for inter-app linking, dependency-only life or a graceful
  // stop window, so owners write them as tokens in description text. Each is
  // carried into v9's own field, or the owner would sign a draft without it.
  if (version === 8) {
    const activation = oldSpec.activation;
    if (activation) v9Spec.activation = activation;

    const edges = oldSpec.dependencyEntries();
    if (edges.length > 0) {
      // Keyed by app name, under the same rule v9 keys components by — so a
      // target is transformed the way its own app name will be when IT is
      // converted, or the edge would point at a name that never exists.
      /** @type {Map<string, {target: string, edge: import('@runonflux/flux-spec').DependencyEdge}>} */
      const byKey = new Map();
      for (const [target, edge] of edges) {
        const key = toV9Name(target);
        if (!key) {
          warnings.push(
            `dependencies: target "${target}" has no valid v9 name and the edge was dropped.`,
          );
          continue;
        }
        if (key !== target) {
          warnings.push(`dependencies: target "${target}" lowercased to "${key}" (v9 requires lowercase)`);
        }
        const taken = byKey.get(key);
        if (taken) {
          throw new Error(
            `Dependency targets "${taken.target}" and "${target}" both become "${key}" in v9, `
            + 'which keys dependencies by app name. The tokens must be corrected before converting.',
          );
        }
        byKey.set(key, { target, edge: { ...edge } });
      }
      const dependencies = Object.fromEntries([...byKey].map(([key, { edge }]) => [key, edge]));

      const count = Object.keys(dependencies).length;
      if (count > MAX_V9_DEPENDENCIES) {
        throw new Error(
          `This app links to ${count} apps, and v9 allows at most ${MAX_V9_DEPENDENCIES}. `
          + 'Reduce the networkWith list before converting.',
        );
      }
      if (count > 0) {
        v9Spec.dependencies = dependencies;
        // Populated and flagged rather than dropped. Losing a setting without
        // saying so is the defect; a draft the network may not accept yet is a
        // thing the owner can see and decide about.
        warnings.push(
          'dependencies: converted from the networkWith token. Inter-app dependencies are '
          + 'feature-gated: the network may refuse the draft until its policy grants them.',
        );
      }
    }
  }

  return { spec: v9Spec, warnings, unresolvedRegions };
}

/**
 * Convert a single legacy component to v9 format.
 * @param {string} name - its v9 name
 * @param {LegacyComponent} comp
 * @param {string[]} composeNames - every component's v9 name, in order
 * @returns {{component: AppComponentV9Wire, warnings: string[]}}
 */
function convertComponent(name, comp, composeNames) {
  /** @type {string[]} */
  const warnings = [];

  /** @type {string} */
  const rawContainerData = comp._field('_containerData') || '';
  /** @type {number} */
  const hdd = comp._field('_hdd');
  // Strict parse: self- and forward-references throw here, so conversion of a
  // spec the production network rejects fails the same way instead of being
  // quietly repaired into something the owner never wrote.
  const parsed = parseContainerData(
    rawContainerData, hdd, composeNames, composeNames.indexOf(name),
  );
  warnings.push(...parsed.warnings);

  // Convert ports
  /** @type {Record<string, import('@runonflux/flux-spec').PortWire>} */
  const ports = {};
  /** @type {Record<string, import('@runonflux/flux-spec').LoadBalancingEntryWire>} */
  const loadBalancing = {};

  /** @type {1|2|3|undefined} */
  const version = comp._field('_version');
  if (version === 1) {
    // v1: singular port/containerPort
    /** @type {number|undefined} */
    const hp = comp._field('_port');
    /** @type {number|undefined} */
    const cp = comp._field('_containerPort');
    if (hp !== undefined && cp !== undefined) {
      ports[`tcp_${hp}`] = { containerPort: cp, hostPort: hp };
    }
  } else {
    // v2-v8: parallel arrays
    /** @type {Array<number|string>} */
    const rawPorts = comp._field('_ports') || [];
    /** @type {Array<number|string>} */
    const rawCPorts = comp._field('_containerPorts') || [];
    /** @type {string[]} */
    const rawDomains = comp._field('_domains') || [];

    // Dedupe domains across ports — in v9 a domain maps a host-header ACL to
    // exactly one backend, so the same domain on multiple ports is invalid.
    // Legacy specs sometimes list the same domain for every port (positional
    // array padding); keep it only on the first port that requested it and
    // warn about the rest.
    /** @type {Map<string, string>} */
    const seenDomains = new Map(); // domain → first port name

    for (let i = 0; i < rawPorts.length; i++) {
      const hp = Number(rawPorts[i]);
      const cp = Number(rawCPorts[i]);
      // Named for the HOST port: two host ports may publish one container
      // port, and a name taken from the container port would give them one
      // v9 entry and drop a port the owner is paying for.
      const portName = `tcp_${hp}`;
      ports[portName] = { containerPort: cp, hostPort: hp };

      // Every port is routed to its platform FQDN; a non-empty domain adds the
      // owner's custom domain on top. A legacy port can pack several domains into one
      // comma-separated string, so split it first. A domain repeated across ports maps
      // to a single backend in v9, so keep it on the first port that requested it and
      // warn about the rest — that port still routes, just without the duplicate.
      /** @type {string[]} */
      const customDomains = [];
      for (const domain of customDomainsFromLegacy(rawDomains[i]) ?? []) {
        if (seenDomains.has(domain)) {
          warnings.push(
            `${name}: domain "${domain}" already used on port ${seenDomains.get(domain)}; dropping duplicate on port ${portName}`,
          );
        } else {
          seenDomains.set(domain, portName);
          customDomains.push(domain);
        }
      }
      loadBalancing[portName] = {
        provider: 'haproxy',
        mode: 'http',
        // null, not [], when the port ends up with no custom domain — dropping every
        // domain as a duplicate lands here too, not just an absent legacy value.
        customDomains: customDomains.length > 0 ? customDomains : null,
        managedCertificates: true,
      };
    }
  }

  // Legacy ports are converted as TCP only. If the app needs UDP,
  // the user must edit port entries before signing.
  if (Object.keys(ports).length > 0) {
    warnings.push(
      `${name}: ports converted as TCP only. If your app requires UDP, edit port entries before signing.`,
    );
  }

  // Convert env — strip keys v9 refuses as a variable name
  const ENV_KEY = new RegExp(FluxAppSpecV9.submissionSchema.$defs.envKeyName.pattern);
  const rawEnvKey = version !== undefined && version <= 3 ? '_enviromentParameters' : '_environmentParameters';
  /** @type {string[]} */
  const rawEnv = comp._field(rawEnvKey) || [];
  /** @type {Array<[string, string]>} */
  const envEntries = [];
  for (const entry of rawEnv) {
    const idx = entry.indexOf('=');
    if (idx > 0) {
      const key = entry.substring(0, idx).trim();
      const value = entry.substring(idx + 1);
      if (ENV_KEY.test(key)) {
        envEntries.push([key, value]);
      } else {
        warnings.push(
          `${name}: dropped invalid env key "${key}" (a v9 variable name is a letter or underscore, then letters, digits, underscores, dots and hyphens)`,
        );
      }
    }
  }

  const env = Object.fromEntries(envEntries);

  let memory = comp.memory;

  // Clamp per-component resources to v9's max (derived from NodeTierV9).
  // Legacy v1-v8 had no per-component caps; v9 does.
  const { cpu: MAX_CPU, memoryMb: MAX_MEMORY } = NodeTierV9.maxAppResources();
  let cpu = comp.cpu;
  if (cpu > MAX_CPU) {
    warnings.push(
      `${name}: cpu ${cpu} exceeds v9 maximum ${MAX_CPU}; clamped`,
    );
    cpu = MAX_CPU;
  }
  if (memory > MAX_MEMORY) {
    warnings.push(
      `${name}: memory ${memory}MB exceeds v9 maximum ${MAX_MEMORY}MB; clamped`,
    );
    memory = MAX_MEMORY;
  }

  // Build sparse component — only include non-default fields
  /** @type {AppComponentV9Wire} */
  const v9Comp = {
    name,
    image: comp.image,
    cpu,
    memory,
    rootFsGb: parsed.persistentStorage.rootFsGb,
    persistentStorage: sparsePersistentStorage(parsed.persistentStorage),
  };

  // Optional fields — only include when non-default
  const rawDesc = comp.description;
  if (rawDesc && rawDesc !== '') v9Comp.description = rawDesc;
  const rawImageAuth = comp.imageAuth;
  if (rawImageAuth && rawImageAuth !== '') v9Comp.imageAuth = rawImageAuth;
  const shutdown = comp.shutdown;
  if (shutdown) v9Comp.shutdown = shutdown.serialize();
  // The node gives every legacy container swap — `MemorySwap` is ram plus a
  // fixed allowance on all of them — and v9 makes that an owner-declared
  // field defaulting to 0. Omitted, the draft describes an app with less than
  // the one it converts, and the storage difference reads as a full update
  // rather than a version change. v9 bills reserved host disk, so carrying it
  // moves the price slightly; the alternative is a spec that is not the app.
  if (comp.swapGb) v9Comp.swapGb = comp.swapGb;
  if (Object.keys(ports).length > 0) v9Comp.ports = ports;
  if (Object.keys(loadBalancing).length > 0) v9Comp.loadBalancing = loadBalancing;
  if (Object.keys(env).length > 0) v9Comp.env = env;
  if (comp.cmd && comp.cmd.length > 0) v9Comp.cmd = comp.cmd;

  return { component: v9Comp, warnings };
}

/**
 * Strip default values from persistentStorage for sparse output.
 * @param {ParsedPersistentStorage} ps
 * @returns {import('@runonflux/flux-spec').PersistentStorageWire}
 */
function sparsePersistentStorage(ps) {
  /** @type {import('@runonflux/flux-spec').PersistentStorageWire} */
  const sparse = {
    sizeGb: ps.sizeGb,
    mounts: ps.mounts,
  };
  if (ps.crossComponentMounts && Object.keys(ps.crossComponentMounts).length > 0) {
    sparse.crossComponentMounts = ps.crossComponentMounts;
  }
  if (ps.sync && /** @type {string} */ (ps.sync.mode) !== 'none') {
    /** @type {{mode: import('@runonflux/flux-spec').SyncModeName, exclude?: string[]}} */
    const sync = { mode: ps.sync.mode };
    if (ps.sync.exclude && ps.sync.exclude.length > 0) {
      sync.exclude = ps.sync.exclude;
    }
    sparse.sync = sync;
  }
  return sparse;
}

/**
 * The legacy app's term in seconds: the spec's own `termSeconds`, which is the
 * wall-clock time its `expire` blocks (or the default lifetime) cover from the
 * height it was confirmed at, across every block-rate change.
 *
 * The default lifetime is the same length at every height, its block count
 * scaling with the block rate, so a spec stating no `expire` converts without
 * a height.
 *
 * @param {LegacySpec} oldSpec
 * @param {number|null|undefined} confirmationHeight - height the spec was last confirmed at
 * @returns {number} seconds
 */
function termSecondsOf(oldSpec, confirmationHeight) {
  const statesTerm = oldSpec.expire !== undefined && oldSpec.expire !== null;
  if (statesTerm && (confirmationHeight === undefined || confirmationHeight === null)) {
    throw new Error('confirmationHeight is required for TTL conversion (needed to determine block rate relative to PON fork)');
  }
  // A spec that states a term has a confirmation height: refused above otherwise.
  return oldSpec.termSeconds({ height: statesTerm ? /** @type {number} */ (confirmationHeight) : 0 });
}

/**
 * Convert v5-v8 contacts string array to v9 contacts object.
 *
 * v8 contacts: ["email@example.com"] or ["F_S_CONTACTS=https://storage..."]
 * v9 contacts: { email: ["email@example.com"] } or { storageRef: "https://storage..." }
 */
// Sensible email regex matching what ajv-formats `email` would accept.
// Catches obvious typos (a@@b.com, no @, no .) without trying to be
// RFC 5322 perfect — the schema does the strict check at submission time.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * @typedef {{contacts: {storageRef: string} | {email: string[]} | null, malformedStorageRef?: string,
 *   droppedEmails?: string[]}} ContactsConversion
 */

/**
 * @param {string[]} rawContacts
 * @returns {ContactsConversion}
 */
function convertContacts(rawContacts) {
  if (!rawContacts || rawContacts.length === 0) {
    return { contacts: null };
  }

  // Check for F_S_CONTACTS storage reference. Tolerates legacy typos like
  // "F_S_CONTACTS==https://..." (extra equals sign).
  const fscRaw = rawContacts.find((c) => c && /^F_S_CONTACTS=/.test(c));
  if (fscRaw) {
    const m = fscRaw.match(/^F_S_CONTACTS=+(.+)$/);
    const url = m ? present(m[1], 'the URL of an F_S_CONTACTS reference').trim() : '';
    if (url.startsWith('https://storage.runonflux.io/v1/contacts/')) {
      return { contacts: { storageRef: url } };
    }
    // Malformed — refuse to fall through to emails (the user clearly intended
    // a storage ref). Caller emits a specific warning.
    return { contacts: null, malformedStorageRef: fscRaw };
  }

  // Plain email addresses — filter out empties and malformed entries.
  const candidates = rawContacts.filter((c) => c && c !== '' && !c.startsWith('F_S_CONTACTS'));
  /** @type {string[]} */
  const valid = [];
  /** @type {string[]} */
  const invalid = [];
  for (const c of candidates) {
    if (EMAIL_RE.test(c)) {
      valid.push(c);
    } else {
      invalid.push(c);
    }
  }

  if (valid.length > 0) {
    /** @type {ContactsConversion} */
    const result = { contacts: { email: valid } };
    if (invalid.length > 0) result.droppedEmails = invalid;
    return result;
  }

  // No valid emails recovered
  /** @type {ContactsConversion} */
  const result = { contacts: null };
  if (invalid.length > 0) result.droppedEmails = invalid;
  return result;
}

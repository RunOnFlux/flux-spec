#!/usr/bin/env node
/**
 * Worst-case wire-form size of a v8 vs v9 spec: build a spec with every field
 * pushed to its ceiling, serialize it through the real classes, count bytes.
 *
 * The number this produces is the evidence behind
 * `SpecConstraintsV9.maxSerializedBytes`. If they disagree, one of them is wrong.
 *
 * Every v9 limit here is READ FROM THE LIVE SCHEMA
 * (`FluxAppSpecV9.submissionSchema`) or from `SpecConstraintsV9`, so the
 * measurement follows the schema rather than a copy of it.
 *
 * v8 limits stay hardcoded. flux-spec's v8 classes only type-check; the hard
 * caps live in FluxOS's `appValidator.js`, which is not importable from here.
 *
 * Exits non-zero if any shape fails to produce a measurement -- a size probe
 * that reports success while measuring nothing is worse than one that crashes.
 */

import {
  Chain,
  FluxAppSpecV9,
  SpecConstraintsV9,
  ValidationError,
  CODES,
  validateSchema,
} from '@runonflux/flux-spec';
import {
  FluxAppSpecV8,
  SealedSpecV8,
  SealedSpecV9,
  CryptoProvider,
} from '@runonflux/flux-spec-backend';

// Mock crypto provider -- byte-accurate for AES-256-GCM, where the ciphertext
// is the same length as the plaintext.
class MockCryptoProvider extends CryptoProvider {
  async encrypt(plaintext /* , aad */) {
    return {
      ciphertext: plaintext.toString('base64'),
      nonce: Buffer.alloc(12).toString('base64'),
      tag: Buffer.alloc(16).toString('base64'),
      algorithm: 'AES-256-GCM',
    };
  }

  async decrypt(encrypted /* , aad */) {
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}

const crypto = new MockCryptoProvider();

// ─── Limits, read from the schema ───────────────────────────────────────────

const SUB = FluxAppSpecV9.submissionSchema;

function schemaNode(path) {
  let cur = SUB;
  for (const seg of path) {
    cur = descend(cur, seg);
    if (cur === undefined) {
      throw new Error(
        `schema path ${path.join('.')} does not resolve -- the schema moved, update this script`,
      );
    }
  }
  return cur;
}

// Walk one segment, stepping through a `oneOf` when the segment lives on a
// branch rather than the node itself (`null | {...}` fields are written that way).
function descend(node, seg) {
  if (node && node[seg] !== undefined) return node[seg];
  for (const b of node?.oneOf || []) {
    if (b && b[seg] !== undefined) return b[seg];
  }
  return undefined;
}

// A `oneOf`-wrapped field (null | constrained value) carries its limits on the
// non-null branch, so look there when the limit is not on the node itself.
function branchWith(node, key) {
  if (node && node[key] !== undefined) return node;
  for (const b of node?.oneOf || []) {
    if (b && b[key] !== undefined) return b;
  }
  return undefined;
}

function limit(path, key) {
  const found = branchWith(schemaNode(path), key);
  const value = found?.[key];
  if (typeof value !== 'number') {
    throw new Error(
      `schema ${path.join('.')}.${key} is not a number -- the schema moved, update this script`,
    );
  }
  return value;
}

const COMP = ['$defs', 'component', 'properties'];
const PSTORE = ['$defs', 'persistentStorage', 'properties'];
const PLACE = ['properties', 'placement', 'properties'];

const V9 = {
  maxComponents: limit(['properties', 'components'], 'maxProperties'),
  nameMaxLength: limit(['properties', 'name'], 'maxLength'),
  descriptionMaxLength: limit(['properties', 'description'], 'maxLength'),
  compDescriptionMaxLength: limit([...COMP, 'description'], 'maxLength'),
  imageMaxLength: limit([...COMP, 'image'], 'maxLength'),
  imageAuthMaxLength: limit([...COMP, 'imageAuth'], 'maxLength'),
  envMaxProperties: limit([...COMP, 'env'], 'maxProperties'),
  envValueMaxLength: limit([...COMP, 'env', 'additionalProperties'], 'maxLength'),
  secretEnvMaxProperties: limit([...COMP, 'secretEnvironment'], 'maxProperties'),
  cmdMaxItems: limit([...COMP, 'cmd'], 'maxItems'),
  entrypointMaxItems: limit([...COMP, 'entrypoint'], 'maxItems'),
  argvTokenMaxLength: limit(['$defs', 'argvToken'], 'maxLength'),
  portsMaxProperties: limit([...COMP, 'ports'], 'maxProperties'),
  portKeyMaxLength: limit(['$defs', 'portKeyName'], 'maxLength'),
  replicaOverridesMaxProperties: limit([...COMP, 'replicaOverrides'], 'maxProperties'),
  replicaKeyMaxLength: limit(['$defs', 'replicaKeyName'], 'maxLength'),
  mountsMaxProperties: limit([...PSTORE, 'mounts'], 'maxProperties'),
  mountPathMaxLength: limit([...PSTORE, 'mounts', 'propertyNames'], 'maxLength'),
  mountSourceMaxLength: limit(['$defs', 'mount', 'properties', 'source'], 'maxLength'),
  xMountsMaxProperties: limit([...PSTORE, 'crossComponentMounts'], 'maxProperties'),
  syncExcludeMaxItems: limit([...PSTORE, 'sync', 'properties', 'exclude'], 'maxItems'),
  syncExcludeMaxLength: limit([...PSTORE, 'sync', 'properties', 'exclude', 'items'], 'maxLength'),
  geoMaxItems: limit([...PLACE, 'geoAllow'], 'maxItems'),
  targetIpsMaxItems: limit([...PLACE, 'targetIps'], 'maxItems'),
  targetOutpointsMaxItems: limit([...PLACE, 'targetOutpoints'], 'maxItems'),
  targetOperatorsMaxItems: limit([...PLACE, 'targetOperators'], 'maxItems'),
  targetOperatorMaxLength: limit([...PLACE, 'targetOperators', 'items'], 'maxLength'),
  customDomainsMaxItems: limit(['$defs', 'haproxyHttp', 'properties', 'customDomains'], 'maxItems'),
  customDomainMaxLength: limit(
    ['$defs', 'haproxyHttp', 'properties', 'customDomains', 'items'],
    'maxLength',
  ),
  contactsEmailMaxItems: limit(['properties', 'contacts', 'properties', 'email'], 'maxItems'),
  contactsEmailMaxLength: limit(
    ['properties', 'contacts', 'properties', 'email', 'items'],
    'maxLength',
  ),
  drainTimeoutMax: limit(
    ['$defs', 'haproxyHttp', 'properties', 'drain', 'properties', 'timeout'],
    'maximum',
  ),
  preStopTimeoutMax: limit([...COMP, 'preStop', 'properties', 'timeout'], 'maximum'),
  gracefulTimeoutMax: limit([...COMP, 'shutdown', 'properties', 'gracefulTimeout'], 'maximum'),
};

// Class-side caps -- these bind tighter than the schema's per-item limits and
// are what actually decide how much of cmd/env a spec may carry.
const CLASS = {
  maxInstances: SpecConstraintsV9.maxInstances,
  maxEnvSizeBytes: SpecConstraintsV9.maxEnvSizeBytes,
  maxSecretEnvSizeBytes: SpecConstraintsV9.maxSecretEnvSizeBytes,
  maxCmdSizeBytes: SpecConstraintsV9.maxCmdSizeBytes,
  maxEntrypointSizeBytes: SpecConstraintsV9.maxEntrypointSizeBytes,
  maxSerializedBytes: SpecConstraintsV9.maxSerializedBytes,
  shutdownBudgetAppWideS: SpecConstraintsV9.shutdownBudgetAppWideS,
  replicaOverrideBudgetAppWideBytes: SpecConstraintsV9.replicaOverrideBudgetAppWideBytes,
};

// ─── v8 limits (FluxOS appValidator.js line refs) ───────────────────────────
const V8 = {
  maxComponents: 10, // appValidator.js:674
  nameMaxLength: 63, // appValidator.js:566
  descriptionMaxLength: 256, // appValidator.js:591, 713
  repotagMaxLength: 200, // appValidator.js:651, 726
  containerDataMaxLength: 200, // appValidator.js:648, 729
  portsMaxItems: 5, // appValidator.js:633, 765
  domainsMaxItems: 5, // (implicit -- paired with ports)
  domainMaxLength: 253, // appValidator.js:637, 749
  envParamsMaxItems: 20, // appValidator.js:654, 732
  envParamMaxLength: 400, // appValidator.js:658, 736
  commandsMaxItems: 20, // appValidator.js:662, 740
  commandMaxLength: 400, // appValidator.js:666, 744
  repoauthMaxLength: 15000, // appValidator.js:785, 795
  contactsMaxItems: 5, // appValidator.js:815
  contactMaxLength: 75, // appValidator.js:819
  geoMaxItems: 10, // appValidator.js:823
  geoMaxLength: 50, // appValidator.js:827
  nodesMaxItems: 120, // appValidator.js:861
  nodeMaxLength: 70, // appValidator.js:865
  instancesMax: 100, // ZelBack/config/default.js:210 (maximumInstances)
};

// ─── Helpers ────────────────────────────────────────────────────────────────
const rep = (n, ch = 'a') => ch.repeat(Math.max(0, n));

const utf8 = (s) => Buffer.byteLength(String(s), 'utf8');

// DNS hostname up to maxLen chars, matching the schema's hostname pattern.
function maxDomain(maxLen = 253) {
  const parts = [];
  let remaining = maxLen;
  while (remaining > 64) {
    parts.push(rep(63));
    remaining -= 64;
  }
  parts.push(rep(Math.max(2, remaining), 'a'));
  return parts.join('.');
}

// Globally-unique near-max DNS hostname. `tag` must be 63 alnum chars or fewer.
function uniqueDomain(tag) {
  const firstLabel = (tag + rep(63 - tag.length)).slice(0, 63);
  return `${firstLabel}.${rep(63)}.${rep(63)}.${rep(59)}`;
}

/**
 * Environment map packed against the class-side budget, which counts raw
 * `utf8(key) + utf8(value)` and ignores JSON punctuation. More entries means
 * more punctuation on the wire for the same budget, so fill every slot.
 */
function packEnv(budgetBytes, valueChar = 'v', keyPrefix = 'K') {
  const slots = V9.envMaxProperties;
  const keys = Array.from({ length: slots }, (_, i) => `${keyPrefix}${String(i).padStart(2, '0')}`);
  const keyBytes = keys.reduce((sum, k) => sum + utf8(k), 0);
  const perValue = Math.min(
    V9.envValueMaxLength,
    Math.floor((budgetBytes - keyBytes) / slots),
  );
  const env = {};
  for (const k of keys) env[k] = rep(perValue, valueChar);
  return env;
}

/**
 * Replica overrides packed against the app-wide budget. Overrides are the one
 * v9 field whose limits multiply -- bounded per replica and again per component
 * -- so they carry an aggregate budget of their own, and the maximal spec has
 * to respect it the same way it respects every per-field limit.
 */
function packOverrides(targetBytes, names, key, maxValueLen) {
  const build = (len) => Object.fromEntries(
    names.map((n) => [n, { env: { [key]: rep(len, 'o') } }]),
  );
  if (names.length === 0) return {};
  const overhead = utf8(JSON.stringify(build(0)));
  const per = Math.floor((targetBytes - overhead) / names.length);
  return build(Math.max(0, Math.min(per, maxValueLen, V9.envValueMaxLength)));
}

/** Argv array packed against the class-side byte budget. */
function packArgv(budgetBytes, maxItems, fillChar) {
  const perItem = V9.argvTokenMaxLength;
  const count = Math.min(maxItems, Math.floor(budgetBytes / perItem));
  return Array.from({ length: count }, () => rep(perItem, fillChar));
}

// ─── v8 builders ────────────────────────────────────────────────────────────
function makeV8Component(i, { withRepoauth }) {
  return {
    name: rep(V8.nameMaxLength).slice(0, -2) + String(i).padStart(2, '0'),
    description: rep(V8.descriptionMaxLength),
    repotag: rep(V8.repotagMaxLength),
    ports: Array.from({ length: V8.portsMaxItems }, (_, j) => 30100 + i * 10 + j),
    containerPorts: Array.from({ length: V8.portsMaxItems }, (_, j) => 40000 + i * 10 + j),
    domains: Array.from({ length: V8.domainsMaxItems }, () => maxDomain(V8.domainMaxLength)),
    environmentParameters: Array.from(
      { length: V8.envParamsMaxItems },
      () => rep(V8.envParamMaxLength, 'e'),
    ),
    commands: Array.from({ length: V8.commandsMaxItems }, () => rep(V8.commandMaxLength, 'c')),
    containerData: rep(V8.containerDataMaxLength, 'd'),
    cpu: 0.1,
    ram: 100,
    hdd: 1,
    repoauth: withRepoauth ? rep(V8.repoauthMaxLength, 'r') : '',
  };
}

function v8TopLevel(extras) {
  return {
    version: 8,
    name: rep(V8.nameMaxLength),
    description: rep(V8.descriptionMaxLength),
    owner: '1' + rep(33, 'A'),
    instances: V8.instancesMax,
    contacts: Array.from({ length: V8.contactsMaxItems }, () => rep(V8.contactMaxLength, 'C')),
    geolocation: Array.from(
      { length: V8.geoMaxItems },
      (_, i) => rep(V8.geoMaxLength, 'g').slice(0, -3) + String(i).padStart(3, '0'),
    ),
    expire: 264000,
    nodes: Array.from({ length: V8.nodesMaxItems }, () => rep(V8.nodeMaxLength, '0')),
    staticip: false,
    datacenter: false,
    ...extras,
  };
}

function buildMaxV8NonEnterprise() {
  const compose = Array.from(
    { length: V8.maxComponents },
    (_, i) => makeV8Component(i, { withRepoauth: false }),
  );
  return v8TopLevel({ compose });
}

// The v8 enterprise wire form is `compose: []` plus an `enterprise` blob. It is
// SealedSpecV8's document, not FluxAppSpecV8's; the cleartext class refuses it.
async function buildMaxV8Enterprise() {
  const compose = Array.from(
    { length: V8.maxComponents },
    (_, i) => makeV8Component(i, { withRepoauth: true }),
  );
  const payload = {
    compose,
    contacts: Array.from({ length: V8.contactsMaxItems }, () => rep(V8.contactMaxLength, 'C')),
  };
  const encrypted = await crypto.encrypt(Buffer.from(JSON.stringify(payload), 'utf8'));
  // An encrypted v8 spec carries no cleartext contacts -- they ride inside the
  // enterprise blob, and the class rejects a populated cleartext array.
  return v8TopLevel({ compose: [], contacts: [], enterprise: encrypted.ciphertext });
}

// ─── v9 builder ─────────────────────────────────────────────────────────────
//
// Two axes, because the maxima live in different shapes:
//
//   placement  candidate -- targetOperators populated, no named replicas
//              pinned    -- an assignment naming replicas, which is what
//                           unlocks per-component replicaOverrides
//   secrecy    plaintext -- imageAuth, secretEnvironment and credential
//                           telemetry must all be absent
//              encrypted -- all three allowed
//
// replicaOverrides dominate everything else, so pinned is the larger shape.
function buildMaxV9({ encrypted, pinned }) {
  const compCount = V9.maxComponents;
  const cpuPer = 14 / compCount;
  const memoryPer = Math.floor(57000 / compCount / 100) * 100;
  const diskPer = Math.floor(780 / compCount);
  const sizeGb = 38;
  const rootFsGb = 38;
  const swapGb = diskPer - sizeGb - rootFsGb;

  const compNames = Array.from(
    { length: compCount },
    (_, i) => `c${String(i).padStart(2, '0')}${rep(V9.nameMaxLength - 3, 'a')}`.slice(
      0,
      V9.nameMaxLength,
    ),
  );

  // Pinned placement: one replica per collateral outpoint, up to the class-side
  // instance cap. Outpoint keys are the longest identity form (64 hex + :vout).
  const replicaCount = pinned ? CLASS.maxInstances : 0;
  const replicaNames = Array.from(
    { length: replicaCount },
    (_, i) => `r${String(i).padStart(V9.replicaKeyMaxLength - 1, '0')}`,
  );
  const outpointKeys = Array.from(
    { length: Math.min(replicaCount, V9.targetOutpointsMaxItems) },
    (_, i) => `${String(i).padStart(64, '0')}:10000`,
  ).sort();

  const assignment = pinned
    ? {
      targetOutpoints: Object.fromEntries(
        outpointKeys.map((k, i) => [k, [replicaNames[i]]]),
      ),
    }
    : null;

  // Mount maps are keyed by destination path; the value repeats the destination
  // and names a source inside the component.
  const mountDestinations = Array.from(
    { length: V9.mountsMaxProperties },
    (_, j) => `/d${j}_${rep(V9.mountPathMaxLength - 5, 'y')}`,
  );
  const mountSources = Array.from(
    { length: V9.mountsMaxProperties },
    (_, j) => `m${j}_${rep(V9.mountSourceMaxLength - 4, 'x')}`,
  );
  const xMountDestinations = Array.from(
    { length: V9.xMountsMaxProperties },
    (_, j) => `/x${j}_${rep(V9.mountPathMaxLength - 5, 'z')}`,
  );

  const makeLbEntry = (compIdx, portIdx) => ({
    provider: 'haproxy',
    mode: 'http',
    customDomains: Array.from(
      { length: V9.customDomainsMaxItems },
      (_, k) => uniqueDomain(`c${compIdx}p${portIdx}d${k}`),
    ),
    managedCertificates: true,
    scheme: 'httpsRedirect',
    balancing: 'roundrobin',
    stickySessions: { cookieName: rep(32, 'c'), maxIdle: '86400s', maxLife: '604800s' },
    healthCheck: {
      path: `/${rep(255, 'h')}`,
      method: 'GET',
      expectedStatus: '200-299',
      interval: '30s',
      timeout: '10s',
      rise: 10,
      fall: 10,
    },
    timeouts: { connect: '30s', server: '300s', httpRequest: '30s', tunnel: '86400s' },
    retries: {
      count: 10,
      retryOn: [
        'conn-failure', 'empty-response', 'junk-response', 'response-timeout',
        '0rtt-rejected', '500', '502', '503', '504',
      ],
      redispatch: true,
    },
    backendTls: { verify: 'required' },
    maxConnectionsPerServer: 10000,
    drain: { timeout: drainTimeout, waitForConnections: true },
  });

  // The base env sits at the class-side budget. Each replica override restates
  // the same keys at the same lengths, so the merged effective env stays inside
  // the same budget while every override still carries a full-sized map.
  const baseEnv = packEnv(CLASS.maxEnvSizeBytes);

  // The graceful-shutdown budget is app-wide, not per-component: FluxOS sums
  // max(drain.timeout) + preStop.timeout + shutdown.gracefulTimeout over every
  // component and rejects the spec if the total exceeds the node's shutdown
  // window. Split the window evenly so the maximal spec still validates -- the
  // fields are integers, so this costs a handful of bytes and nothing more.
  const perComponentShutdownS = Math.floor(CLASS.shutdownBudgetAppWideS / compCount);
  const perComponentOverrideBytes = Math.floor(
    CLASS.replicaOverrideBudgetAppWideBytes / compCount,
  );
  // An override deep-merges over the component's own env, and the MERGED
  // result carries the per-replica env budget. The base env is already at that
  // budget, so an override that introduces a new key busts it -- it has to
  // replace an existing one, and its value can only grow by whatever the
  // replaced value gave back.
  const overrideKey = Object.keys(baseEnv)[0];
  const baseEnvRaw = Object.entries(baseEnv)
    .reduce((sum, [k, v]) => sum + utf8(k) + utf8(v), 0);
  const overrideValueMax = CLASS.maxEnvSizeBytes - baseEnvRaw + utf8(baseEnv[overrideKey]);
  const overrides = packOverrides(
    perComponentOverrideBytes,
    replicaNames,
    overrideKey,
    overrideValueMax,
  );
  const drainTimeout = Math.min(V9.drainTimeoutMax, perComponentShutdownS - 2);
  const preStopTimeout = Math.max(
    1,
    Math.min(V9.preStopTimeoutMax, perComponentShutdownS - drainTimeout - 1),
  );
  const gracefulTimeout = Math.max(
    1,
    Math.min(
      V9.gracefulTimeoutMax,
      perComponentShutdownS - drainTimeout - preStopTimeout,
    ),
  );

  const components = {};
  for (let i = 0; i < compCount; i++) {
    const compName = compNames[i];
    const portNames = Array.from(
      { length: V9.portsMaxProperties },
      (_, j) => `p${j}_${rep(V9.portKeyMaxLength - 3, 'a')}`,
    );


    components[compName] = {
      name: compName,
      description: rep(V9.compDescriptionMaxLength),
      image: `registry.example.com:5000/${rep(V9.imageMaxLength - 40, 'a')}:tag12`,
      imageAuth: encrypted ? rep(V9.imageAuthMaxLength, 'I') : null,
      cpu: cpuPer,
      memory: memoryPer,
      swapGb,
      rootFsGb,
      persistentStorage: {
        sizeGb,
        mounts: Object.fromEntries(
          mountDestinations.map((dest, j) => [
            dest,
            { source: mountSources[j], destination: dest, type: 'directory' },
          ]),
        ),
        crossComponentMounts: i === 0 ? {} : Object.fromEntries(
          xMountDestinations.map((dest, j) => [
            dest,
            { sourceComponent: compNames[0], source: mountSources[j], destination: dest },
          ]),
        ),
        sync: {
          mode: 'sync',
          exclude: Array.from(
            { length: V9.syncExcludeMaxItems },
            (_, j) => `${rep(V9.syncExcludeMaxLength - 4, 's')}${String(j).padStart(4, '0')}`,
          ),
        },
      },
      ports: Object.fromEntries(
        portNames.map((name, j) => [
          name,
          { containerPort: 40000 + i * 10 + j, hostPort: 30100 + i * 10 + j, protocol: 'tcp' },
        ]),
      ),
      loadBalancing: Object.fromEntries(
        portNames.map((name, j) => [name, makeLbEntry(i, j)]),
      ),
      env: baseEnv,
      ...(encrypted
        ? { secretEnvironment: packEnv(CLASS.maxSecretEnvSizeBytes, 's', 'S') }
        : {}),
      ...(pinned ? { replicaOverrides: overrides } : {}),
      cmd: packArgv(CLASS.maxCmdSizeBytes, V9.cmdMaxItems, 'c'),
      entrypoint: packArgv(CLASS.maxEntrypointSizeBytes, V9.entrypointMaxItems, 'e'),
      init: true,
      autoUpdate: true,
      shutdown: { gracefulTimeout },
      preStop: {
        type: 'exec',
        cmd: packArgv(CLASS.maxCmdSizeBytes, V9.cmdMaxItems, 'p'),
        timeout: preStopTimeout,
      },
      livenessProbe: {
        cmd: packArgv(CLASS.maxCmdSizeBytes, V9.cmdMaxItems, 'l'),
        interval: 30,
        timeout: 5,
        retries: 3,
        startPeriod: 10,
      },
      dependsOn: null,
    };
  }

  const geoEntry = (continent, country, i) => ({
    continent,
    country,
    region: `${country}-${String(i).padStart(3, '0')}`.slice(0, 6),
  });

  const placement = {
    staticIp: false,
    dataCenter: false,
    geoAllow: Array.from({ length: V9.geoMaxItems }, (_, i) => geoEntry('EU', 'DE', i)),
    geoDeny: Array.from({ length: V9.geoMaxItems }, (_, i) => geoEntry('NA', 'US', i)),
    ...(pinned
      ? { targetIps: [], targetOutpoints: outpointKeys, targetOperators: [], mode: 'pinned' }
      : {
        targetIps: [],
        targetOutpoints: [],
        targetOperators: Array.from(
          { length: V9.targetOperatorsMaxItems },
          (_, i) => `${String(i).padStart(4, '0')}${rep(V9.targetOperatorMaxLength - 4, 'k')}`,
        ),
        mode: 'candidate',
      }),
  };

  return {
    version: 9,
    name: rep(V9.nameMaxLength),
    description: rep(V9.descriptionMaxLength),
    owner: '1' + rep(33, 'A'),
    ...(pinned ? { instances: replicaCount } : { instances: CLASS.maxInstances }),
    ttl: 31536000,
    network: { mode: 'isolated', mesh: false },
    placement,
    ...(assignment ? { assignment } : {}),
    components,
    contacts: {
      email: Array.from(
        { length: V9.contactsEmailMaxItems },
        (_, i) => `${rep(V9.contactsEmailMaxLength - 16, 'x')}${i}@example.com`,
      ),
      storageRef: null,
    },
    referral: rep(20, 'z'),
    marketplace: {
      templateId: '00000000-0000-4000-8000-000000000000',
      templateVersion: 1,
      configId: '00000000-0000-4000-8000-000000000001',
    },
  };
}

// ─── Measure ────────────────────────────────────────────────────────────────
const measure = (obj) => Buffer.byteLength(JSON.stringify(obj), 'utf8');

const fmt = (bytes) => `${bytes.toLocaleString().padStart(11)} bytes (${(bytes / 1024).toFixed(1).padStart(8)} KB)`;

const results = [];

function record(label, bytes) {
  results.push({ label, bytes });
}

function fail(label, err) {
  const detail = err?.errors?.length
    ? err.errors.slice(0, 5).map((e) => `${(e.path || []).join('.')}: ${e.message}`).join('; ')
    : (err?.message || String(err));
  results.push({ label, bytes: null, error: detail, total: err?.errors?.length });
}

/**
 * The submission size cap firing is a RESULT, not a defect in this script: the
 * blob measurement recorded just above it is exactly the number we came for,
 * and the rejection is what the cap does to a spec of that size. Anything else
 * that throws is a builder that no longer matches the schema, and must fail the
 * run.
 */
function isSizeCapRejection(err) {
  if (!ValidationError.isValidationError(err)) return false;
  return (err.errors || []).some((e) => e.code === CODES.DOCUMENT_TOO_LARGE);
}

async function measureV9({ encrypted, pinned }) {
  const label = `v9 ${encrypted ? 'encrypted' : 'plaintext'} ${pinned ? 'pinned' : 'candidate'}`;

  // The cap is defined against the raw submission blob, before any validation,
  // so measure that first -- it is the only figure available for a shape the
  // cap refuses.
  const blob = buildMaxV9({ encrypted, pinned });
  const blobBytes = measure(blob);
  record(`${label} (submission blob)`, blobBytes);

  let spec;
  try {
    spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
  } catch (err) {
    if (isSizeCapRejection(err)) {
      // The size guard runs BEFORE schema and semantic validation, so a shape
      // it refuses is never otherwise checked. Validate the blob against the
      // submission schema directly, or the run would be asserting that this
      // spec is legal on the strength of nothing having looked at it.
      const schemaErrors = validateSchema(blob, FluxAppSpecV9.submissionSchema);
      if (schemaErrors.length > 0) {
        fail(`${label} (schema, checked past the size guard)`, { errors: schemaErrors });
        return;
      }
      results.push({
        label: `${label} (accepted by cap)`,
        bytes: null,
        rejectedByCap: true,
      });
      return;
    }
    fail(`${label} (construction)`, err);
    return;
  }

  const errs = spec.validateSemantics({ encrypted });
  if (errs.length > 0) {
    fail(`${label} (semantics)`, { errors: errs });
    return;
  }

  if (encrypted) {
    const enc = await SealedSpecV9.fromSpec(spec, crypto);
    record(`${label} (wire envelope)`, measure(enc.serialize()));
  } else {
    record(`${label} (wire)`, measure(spec.serialize()));
    record(`${label} (canonical/signing)`, measure(spec.toCanonical()));
  }
}

async function main() {
  try {
    const spec = FluxAppSpecV8.fromSubmission(buildMaxV8NonEnterprise());
    record('v8 non-enterprise (canonical)', measure(spec.toCanonical()));
  } catch (err) {
    fail('v8 non-enterprise (canonical)', err);
  }

  try {
    const enc = SealedSpecV8.fromSubmission(await buildMaxV8Enterprise());
    record('v8 enterprise (wire)', measure(enc.serialize()));
  } catch (err) {
    fail('v8 enterprise (wire)', err);
  }

  for (const encrypted of [false, true]) {
    for (const pinned of [false, true]) {
      await measureV9({ encrypted, pinned });
    }
  }

  // --- Report ---------------------------------------------------------------
  console.log('--- Max wire-form spec size (measured via the real spec classes) ---\n');
  const width = Math.max(...results.map((r) => r.label.length));
  for (const r of results) {
    if (r.rejectedByCap) {
      console.log(`${r.label.padEnd(width)} : NO -- refused by maxSerializedBytes`);
    } else if (r.bytes === null) {
      console.log(`${r.label.padEnd(width)} : FAILED`);
    } else {
      console.log(`${r.label.padEnd(width)} : ${fmt(r.bytes)}`);
    }
  }

  const cap = CLASS.maxSerializedBytes;
  const blobs = results.filter((r) => r.bytes !== null && r.label.includes('submission blob'));
  const largest = blobs.reduce((max, r) => (r.bytes > max.bytes ? r : max), { bytes: -1, label: 'none' });

  console.log(`\nSpecConstraintsV9.maxSerializedBytes : ${fmt(cap)}`);
  if (largest.bytes > 0) {
    console.log(`largest v9 submission blob          : ${fmt(largest.bytes)}`);
    console.log(`  ${largest.label}`);
    console.log(`share of cap                        : ${((largest.bytes / cap) * 100).toFixed(1)}%`);
    if (largest.bytes > cap) {
      console.log(
        `\nThe cap REJECTS the largest schema-valid v9 spec, which is ${(largest.bytes / cap).toFixed(1)}x the cap.`,
      );
      console.log(
        'That blob passes the submission schema -- every per-field limit is satisfied.',
      );
      console.log(
        'So the cap is a policy bound well below the schema maximum, not headroom',
      );
      console.log(
        'above it. Class-side semantic validation cannot be run on these shapes: the',
      );
      console.log(
        'size guard precedes it, so only their schema validity is established here.',
      );
    }
  }

  const failures = results.filter((r) => r.bytes === null && !r.rejectedByCap);
  if (failures.length > 0) {
    console.log(`\n${failures.length} shape(s) produced no measurement:\n`);
    for (const f of failures) {
      console.log(`  ${f.label}`);
      console.log(`    ${f.error}${f.total ? ` (+${Math.max(0, f.total - 5)} more)` : ''}`);
    }
    console.log('\nThis script measures nothing useful while any shape fails.');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

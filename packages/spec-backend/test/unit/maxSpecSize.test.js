import { assert, expect } from 'chai';
import {
  Chain,
  FluxAppSpecV9,
  SpecConstraintsV9,
  ValidationError,
} from '@runonflux/flux-spec';
import {
  FluxAppSpecV8,
  SealedSpecV8,
  SealedSpecV9,
  CryptoProvider,
} from '../../src/index.js';
import { asSealedSpec } from '../../src/domain/SealedSpecBase.js';

// The worst-case wire form of each spec shape: every field pushed to its
// ceiling, built through the real doors, measured in bytes. It is the evidence
// behind SpecConstraintsV9.maxSerializedBytes, which must sit above what the
// schema permits: a cap below it would be a second, invisible limit.
//
// Every v9 limit is read from the live schema (FluxAppSpecV9.submissionSchema)
// or from SpecConstraintsV9. v8's caps live in FluxOS's appValidator.js, which
// is not importable here, so they are stated.

// The longest identity an owner can be: an Ethereum address.
const LONGEST_OWNER = `0x${'a'.repeat(40)}`;

// Byte-accurate for AES-256-GCM, whose ciphertext is as long as its plaintext.
class MockCryptoProvider extends CryptoProvider {
  /**
   * @param {Uint8Array} plaintext
   * @returns {Promise<import('@runonflux/flux-spec').EncryptedPayload>}
   * @override
   */
  async encrypt(plaintext) {
    return {
      ciphertext: Buffer.from(plaintext).toString('base64'),
      nonce: Buffer.alloc(12).toString('base64'),
      tag: Buffer.alloc(16).toString('base64'),
      algorithm: 'AES-256-GCM',
    };
  }

  /**
   * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted
   * @returns {Promise<Uint8Array>}
   * @override
   */
  async decrypt(encrypted) {
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}

const crypto = new MockCryptoProvider();

// ─── Limits, read from the schema ───────────────────────────────────────────

/** @typedef {Record<string, unknown>} SchemaNode */

/**
 * @param {unknown} value
 * @returns {value is SchemaNode}
 */
const isNode = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const SUB = FluxAppSpecV9.submissionSchema;

/**
 * The node a `$ref` names, within the submission schema.
 * @param {SchemaNode} node
 * @returns {SchemaNode|undefined}
 */
function refTarget(node) {
  const ref = node['$ref'];
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  /** @type {unknown} */
  let cur = SUB;
  for (const segment of ref.slice(2).split('/')) cur = isNode(cur) ? cur[segment] : undefined;
  return isNode(cur) ? cur : undefined;
}

/**
 * The node that states `key`: the node itself, a `oneOf` branch (`null | {...}`
 * fields are written that way), or the node its `$ref` names, which in JSON
 * Schema 2020-12 applies beside the node's own keywords.
 * @param {unknown} node
 * @param {string} key
 * @returns {SchemaNode|undefined}
 */
function lookup(node, key) {
  if (!isNode(node)) return undefined;
  if (node[key] !== undefined) return node;
  for (const branch of Array.isArray(node['oneOf']) ? node['oneOf'] : []) {
    if (isNode(branch) && branch[key] !== undefined) return branch;
  }
  const target = refTarget(node);
  return target === undefined ? undefined : lookup(target, key);
}

/**
 * @param {string[]} path
 * @returns {unknown}
 */
function schemaNode(path) {
  /** @type {unknown} */
  let cur = SUB;
  for (const segment of path) {
    cur = lookup(cur, segment)?.[segment];
    if (cur === undefined) throw new Error(`schema path ${path.join('.')} does not resolve: the schema moved, update this test`);
  }
  return cur;
}

/**
 * @param {string[]} path
 * @param {string} key
 * @returns {number}
 */
function limit(path, key) {
  const value = lookup(schemaNode(path), key)?.[key];
  if (typeof value !== 'number') throw new Error(`schema ${path.join('.')}.${key} is not a number: the schema moved, update this test`);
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
/**
 * @param {number} n
 * @param {string} [ch]
 */
const rep = (n, ch = 'a') => ch.repeat(Math.max(0, n));

/** @param {string} s */
const utf8 = (s) => Buffer.byteLength(s, 'utf8');

/**
 * A DNS hostname of up to maxLen characters, matching the schema's hostname pattern.
 * @param {number} [maxLen]
 */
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

/**
 * A unique near-maximum DNS hostname.
 * @param {string} tag - 63 alphanumeric characters or fewer
 */
function uniqueDomain(tag) {
  const firstLabel = (tag + rep(63 - tag.length)).slice(0, 63);
  return `${firstLabel}.${rep(63)}.${rep(63)}.${rep(59)}`;
}

/**
 * Environment map packed against the class-side budget, which counts raw
 * `utf8(key) + utf8(value)` and ignores JSON punctuation. More entries means
 * more punctuation on the wire for the same budget, so fill every slot.
 */
/**
 * @param {number} budgetBytes
 * @param {string} [valueChar]
 * @param {string} [keyPrefix]
 * @returns {Record<string, string>}
 */
function packEnv(budgetBytes, valueChar = 'v', keyPrefix = 'K') {
  const slots = V9.envMaxProperties;
  const keys = Array.from({ length: slots }, (_, i) => `${keyPrefix}${String(i).padStart(2, '0')}`);
  const keyBytes = keys.reduce((sum, k) => sum + utf8(k), 0);
  const perValue = Math.min(
    V9.envValueMaxLength,
    Math.floor((budgetBytes - keyBytes) / slots),
  );
  /** @type {Record<string, string>} */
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
/**
 * @param {number} targetBytes
 * @param {string[]} names
 * @param {string} key
 * @param {number} maxValueLen
 */
function packOverrides(targetBytes, names, key, maxValueLen) {
  const build = (/** @type {number} */ len) => Object.fromEntries(
    names.map((n) => [n, { env: { [key]: rep(len, 'o') } }]),
  );
  if (names.length === 0) return {};
  const overhead = utf8(JSON.stringify(build(0)));
  const per = Math.floor((targetBytes - overhead) / names.length);
  return build(Math.max(0, Math.min(per, maxValueLen, V9.envValueMaxLength)));
}

/** Argv array packed against the class-side byte budget. */
/**
 * @param {number} budgetBytes
 * @param {number} maxItems
 * @param {string} fillChar
 */
function packArgv(budgetBytes, maxItems, fillChar) {
  const perItem = V9.argvTokenMaxLength;
  const count = Math.min(maxItems, Math.floor(budgetBytes / perItem));
  return Array.from({ length: count }, () => rep(perItem, fillChar));
}

// ─── v8 builders ────────────────────────────────────────────────────────────
/**
 * @param {number} i
 * @param {{withRepoauth: boolean}} options
 */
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
    containerData: `/${rep(V8.containerDataMaxLength - 1, 'd')}`,
    cpu: 0.1,
    ram: 100,
    hdd: 1,
    repoauth: withRepoauth ? rep(V8.repoauthMaxLength, 'r') : '',
  };
}

/** @param {Record<string, unknown>} extras */
function v8TopLevel(extras) {
  return {
    version: 8,
    name: rep(V8.nameMaxLength),
    description: rep(V8.descriptionMaxLength),
    owner: LONGEST_OWNER,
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
  // A cleartext v8 spec states it is not sealed, and selects no nodes: only a
  // sealed one may.
  return v8TopLevel({ compose, nodes: [], enterprise: '' });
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
/**
 * @param {{encrypted: boolean, pinned: boolean}} shape
 * @returns {Record<string, unknown>}
 */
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

  const makeLbEntry = (/** @type {number} */ compIdx, /** @type {number} */ portIdx) => ({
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
  const [first] = Object.entries(baseEnv);
  if (first === undefined) throw new Error('the base env holds no key to override');
  const [overrideKey, overriddenValue] = first;
  const baseEnvRaw = Object.entries(baseEnv)
    .reduce((sum, [k, v]) => sum + utf8(k) + utf8(v), 0);
  const overrideValueMax = CLASS.maxEnvSizeBytes - baseEnvRaw + utf8(overriddenValue);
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

  /** @type {Record<string, unknown>} */
  const components = {};
  for (let i = 0; i < compCount; i++) {
    const compName = compNames[i];
    if (compName === undefined) throw new Error(`no component name ${i}`);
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

  const geoEntry = (/** @type {string} */ continent, /** @type {string} */ country, /** @type {number} */ i) => ({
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
    owner: LONGEST_OWNER,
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

const measure = (/** @type {unknown} */ obj) => Buffer.byteLength(JSON.stringify(obj), 'utf8');

/**
 * What a door refused, as messages, or none: a builder that drifts from the
 * rules shows which rule it broke.
 * @param {() => unknown} build
 * @returns {string[]}
 */
function refusals(build) {
  try {
    build();
    return [];
  } catch (error) {
    if (!ValidationError.isValidationError(error)) throw error;
    return error.errors.map((e) => `${e.path.join('.')}: ${e.message}`);
  }
}

describe('the worst-case spec sizes', () => {
  it('builds a v8 cleartext spec at every ceiling through its door', () => {
    expect(refusals(() => FluxAppSpecV8.fromSubmission(buildMaxV8NonEnterprise(), { chain: Chain.MAIN }))).to.deep.equal([]);
  });

  it('builds a v8 sealed spec at every ceiling through its door', async () => {
    const doc = await buildMaxV8Enterprise();
    expect(refusals(() => SealedSpecV8.fromSubmission(doc, { chain: Chain.MAIN }))).to.deep.equal([]);
  });

  /** @type {Array<{encrypted: boolean, pinned: boolean}>} */
  const SHAPES = [false, true].flatMap((encrypted) => [false, true].map((pinned) => ({ encrypted, pinned })));

  for (const { encrypted, pinned } of SHAPES) {
    const label = `${encrypted ? 'a private' : 'a public'} ${pinned ? 'pinned' : 'candidate'} v9 spec`;

    it(`builds ${label} at every ceiling through its door, under the size cap`, async function builds() {
      this.timeout(30_000);
      const blob = buildMaxV9({ encrypted, pinned });
      expect(measure(blob), 'the submission blob').to.be.at.most(SpecConstraintsV9.maxSerializedBytes);
      if (encrypted) {
        const opened = FluxAppSpecV9.fromPrivateSubmission(blob, { chain: Chain.MAIN });
        const sealed = asSealedSpec(await opened.seal(crypto), 'maxSpecSize');
        expect(measure(sealed.serialize()), 'the sealed envelope').to.be.at.most(SpecConstraintsV9.maxEncryptedSpecBytes);
      } else {
        const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
        assert.instanceOf(spec, FluxAppSpecV9);
      }
    });
  }

  it('the largest v9 shape is the private pinned one: replica overrides dominate', function largest() {
    this.timeout(30_000);
    const sizes = SHAPES.map((shape) => ({ shape, bytes: measure(buildMaxV9(shape)) }));
    const largest = sizes.reduce((a, b) => (b.bytes > a.bytes ? b : a));
    expect(largest.shape).to.deep.equal({ encrypted: true, pinned: true });
  });
});

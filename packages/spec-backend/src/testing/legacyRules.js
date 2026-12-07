/**
 * The v1-v8 validation rules as data, for comparing an implementation's
 * verdict with this library's on the same documents.
 *
 * Each row of `LEGACY_RULE_ROWS` is one rule: `mutate` edits a clone of a
 * stored v1-v8 document (a base) and returns false when the base cannot carry
 * the mutation; `expect` is the network's verdict the row exists to see
 * (`'accept'` or `'refuse'`); `versions` limits the spec versions it applies
 * to; `heights` replaces the base's own height, for a rule that switches on at
 * a block; `oracleView` is the document the other implementation sees when it
 * differs from the library's; `context.isPrivate` submits it through
 * OpenedSpec, the private door.
 *
 * `LEGACY_RULE_DIVERGENCES` lists where this library answers differently from
 * the network on purpose, per rule and door (`deserialize`, `fromSubmission`),
 * each with its reason.
 *
 * A comparison feeds every base through every row at every height, through the
 * other implementation and through both library doors, and asserts the
 * verdicts agree except where a divergence names the rule and door. A base the
 * unmutated document is not accepted at, on both sides, is no vehicle for that
 * row; a row with no live comparison that saw its `expect` tested nothing.
 */

import { present } from '@runonflux/flux-spec/internal';

/** @import { LegacyRuleRow } from './types.js' */
/** @import { LegacyRuleDivergence } from './types.js' */
/** @import { SpecDocument } from '@runonflux/flux-spec' */
/** @import { SpecBlob } from '@runonflux/flux-spec' */

/** @param {SpecDocument} doc */
const flat = (doc) => doc.version <= 3;
/**
 * @param {unknown} value
 * @returns {value is SpecBlob}
 */
const isBlob = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// A stored v4-v8 document's components; it has at least one.
/**
 * @param {SpecDocument} doc
 * @returns {SpecBlob[]}
 */
const composeOf = (doc) => {
  const { compose } = doc;
  if (!Array.isArray(compose) || !compose.every(isBlob)) throw new TypeError(`a v${doc.version} document's compose is a list of components`);
  return compose;
};
// A row reads a component only where its version and the base hold one at `i`.
/**
 * @param {SpecDocument} doc
 * @param {number} i
 */
const componentAt = (doc, i) => present(composeOf(doc)[i], `component ${i} of a v${doc.version} document`);
/**
 * @param {SpecDocument} doc
 * @returns {SpecBlob}
 */
const comp = (doc) => (flat(doc) ? doc : componentAt(doc, 0));
/** @param {SpecDocument} doc */
const envKey = (doc) => (flat(doc) ? 'enviromentParameters' : 'environmentParameters');
/** @param {SpecDocument} doc */
const strPorts = (doc) => doc.version === 2 || doc.version === 3;
/**
 * @param {SpecDocument} doc
 * @param {number} port
 */
const setHostPort = (doc, port) => {
  if (doc.version === 1) doc.port = port;
  else if (flat(doc)) doc.ports = [String(port)];
  else componentAt(doc, 0).ports = [port];
  return true;
};
// A component with no ports cannot carry a container-port mutation.
/**
 * @param {SpecDocument} doc
 * @param {number} port
 */
const setContainerPort = (doc, port) => {
  const c = comp(doc);
  if (!Array.isArray(c.containerPorts) || c.containerPorts.length === 0) return false;
  c.containerPorts = c.containerPorts.map((p, i) => (i === 0 ? (strPorts(doc) ? String(port) : port) : p));
  return true;
};
/**
 * @param {SpecDocument} doc
 * @param {string} domain
 */
const setFirstDomain = (doc, domain) => {
  const c = comp(doc);
  if (!Array.isArray(c.domains) || c.domains.length === 0) return false;
  c.domains = c.domains.map((x, i) => (i === 0 ? domain : x));
  return true;
};
/**
 * @param {SpecDocument} doc
 * @param {number} n
 */
const withPorts = (doc, n) => {
  if (doc.version === 1) return false;
  const c = comp(doc);
  const ports = Array.from({ length: n }, (_, i) => 31000 + i);
  c.ports = strPorts(doc) ? ports.map(String) : ports;
  c.containerPorts = ports.map(() => (strPorts(doc) ? '80' : 80));
  c.domains = ports.map(() => '');
  return true;
};
// Each clone at the smallest resources a component can declare, so the only
// thing the count can trip is the count: the oracle holds no capacity rule.
/**
 * @param {SpecDocument} doc
 * @param {number} n
 */
const withComponents = (doc, n) => {
  if (flat(doc)) return false;
  doc.compose = Array.from({ length: n }, (_, i) => ({
    ...componentAt(doc, 0),
    name: `web${i}`,
    ports: [31000 + i],
    containerPorts: [80],
    domains: [''],
    cpu: 0.1,
    ram: 100,
    hdd: 1,
  }));
  return true;
};
/** @param {number} min */
const from = (min) => (/** @type {number} */ v) => v >= min;
// Three components at the given cpus, everything else minimal; false on a flat base.
/**
 * @param {SpecDocument} doc
 * @param {number[]} cpus
 */
const withCpus = (doc, cpus) => {
  if (!withComponents(doc, cpus.length)) return false;
  composeOf(doc).forEach((c, i) => { c.cpu = cpus[i]; });
  return true;
};

/** @type {[number, number]} */
const PORT_GATE = [1_419_999, 1_420_000];
/** @type {[number, number]} */
const COMPOSE_GATE = [1_299_999, 1_300_000];
/** @type {[number, number]} */
const INSTANCE_GATE = [2_176_518, 2_176_519];

/** @type {LegacyRuleRow[]} */
export const LEGACY_RULE_ROWS = [
  { rule: 'name over its length', expect: 'refuse', mutate: (d) => { d.name = 'a'.repeat(d.version === 8 ? 64 : 33); } },
  { rule: 'name at its length', expect: 'accept', mutate: (d) => { d.name = 'a'.repeat(d.version === 8 ? 63 : 32); } },
  { rule: 'name with an underscore', expect: 'refuse', mutate: (d) => { d.name = 'my_app'; } },
  { rule: 'name with an internal hyphen', expect: 'refuse', versions: (v) => v <= 7, mutate: (d) => { d.name = 'my-app'; } },
  { rule: 'v8 name with an internal hyphen', expect: 'accept', versions: (v) => v === 8, mutate: (d) => { d.name = 'my-app'; } },
  { rule: 'v8 name with a trailing hyphen', expect: 'refuse', versions: (v) => v === 8, mutate: (d) => { d.name = 'myapp-'; } },
  { rule: 'name starting with zel', expect: 'refuse', mutate: (d) => { d.name = 'zelapp'; } },
  { rule: 'name starting with flux', expect: 'refuse', mutate: (d) => { d.name = 'fluxapp'; } },
  { rule: 'the name watchtower in any case', expect: 'refuse', mutate: (d) => { d.name = 'WatchTower'; } },
  { rule: 'a reserved prefix in another case', expect: 'accept', mutate: (d) => { d.name = 'Zelapp'; } },
  { rule: 'description over its length', expect: 'refuse', mutate: (d) => { d.description = 'a'.repeat(257); } },
  { rule: 'description at its length', expect: 'accept', mutate: (d) => { d.description = 'a'.repeat(256); } },

  { rule: 'host port below the legacy range, before the range opened', expect: 'refuse', heights: [PORT_GATE[0]], mutate: (d) => setHostPort(d, 30999) },
  { rule: 'host port below the legacy range, once the range opened', expect: 'accept', heights: [PORT_GATE[1]], mutate: (d) => setHostPort(d, 30999) },
  { rule: 'host port above the legacy range, before the range opened', expect: 'refuse', heights: [PORT_GATE[0]], mutate: (d) => setHostPort(d, 40000) },
  { rule: 'host port above the legacy range, once the range opened', expect: 'accept', heights: [PORT_GATE[1]], mutate: (d) => setHostPort(d, 40000) },
  { rule: 'a reserved host port', expect: 'refuse', mutate: (d) => setHostPort(d, 22) },
  { rule: 'a host port in a reserved range', expect: 'refuse', mutate: (d) => setHostPort(d, 16150) },
  { rule: 'host port 0', expect: 'refuse', mutate: (d) => setHostPort(d, 0) },
  { rule: 'host port 65536', expect: 'refuse', mutate: (d) => setHostPort(d, 65536) },
  { rule: 'container port 65536', expect: 'refuse', mutate: (d) => {
    if (d.version === 1) { d.containerPort = 65536; return true; }
    return setContainerPort(d, 65536);
  } },
  { rule: 'container port 0', expect: 'accept', versions: (v) => v >= 2, mutate: (d) => setContainerPort(d, 0) },
  { rule: 'v1 container port 0', expect: 'refuse', versions: (v) => v === 1, mutate: (d) => { d.containerPort = 0; } },
  { rule: 'six host ports', expect: 'refuse', versions: from(2), mutate: (d) => withPorts(d, 6) },
  { rule: 'five host ports', expect: 'accept', versions: from(2), mutate: (d) => withPorts(d, 5) },
  { rule: 'container ports that do not pair with the host ports', expect: 'refuse', versions: from(2), mutate: (d) => {
    const c = comp(d);
    if (!Array.isArray(c.containerPorts)) return false;
    c.containerPorts = [...c.containerPorts, strPorts(d) ? '81' : 81];
    return true;
  } },
  { rule: 'domains that do not pair with the host ports', expect: 'refuse', versions: from(2), mutate: (d) => {
    const c = comp(d);
    if (!Array.isArray(c.domains)) return false;
    c.domains = [...c.domains, ''];
    return true;
  } },
  { rule: 'a domain over its length', expect: 'refuse', versions: from(2), mutate: (d) => setFirstDomain(d, 'a'.repeat(254)) },
  { rule: 'a domain at its length', expect: 'accept', versions: from(2), mutate: (d) => setFirstDomain(d, 'a'.repeat(253)) },

  { rule: 'repotag over its length', expect: 'refuse', mutate: (d) => { comp(d).repotag = 'a'.repeat(201); } },
  { rule: 'container data of one character', expect: 'refuse', mutate: (d) => { comp(d).containerData = '/'; } },
  { rule: 'container data over its length', expect: 'refuse', mutate: (d) => { comp(d).containerData = `/${'a'.repeat(200)}`; } },
  { rule: 'container data at its length', expect: 'accept', mutate: (d) => { comp(d).containerData = `/${'a'.repeat(199)}`; } },
  { rule: 'a mount segment with whitespace at an end', expect: 'accept', mutate: (d) => { comp(d).containerData = ' g:/data'; } },
  { rule: 'a mount string that is only whitespace', expect: 'accept', mutate: (d) => { comp(d).containerData = '  '; } },
  { rule: 'a primary mount with two sync flags', expect: 'accept', mutate: (d) => { comp(d).containerData = 'gs:/data'; } },
  { rule: 'a primary mount with one sync flag', expect: 'accept', mutate: (d) => { comp(d).containerData = 'g:/data'; } },
  { rule: 'a mount of a component listed later', expect: 'accept', versions: from(4), mutate: (d) => {
    if (composeOf(d).length < 2) return false;
    componentAt(d, 0).containerData = '/data|1:/shared';
    return true;
  } },
  { rule: 'a mount of a component listed earlier', expect: 'accept', versions: from(4), mutate: (d) => {
    if (composeOf(d).length < 2) return false;
    componentAt(d, 1).containerData = '/data|0:/shared';
    return true;
  } },
  { rule: 'environment over its count', expect: 'refuse', mutate: (d) => { comp(d)[envKey(d)] = Array.from({ length: 21 }, (_, i) => `K${i}=v`); } },
  { rule: 'environment at its count', expect: 'accept', mutate: (d) => { comp(d)[envKey(d)] = Array.from({ length: 20 }, (_, i) => `K${i}=v`); } },
  { rule: 'an environment entry over its length', expect: 'refuse', mutate: (d) => { comp(d)[envKey(d)] = [`K=${'v'.repeat(399)}`]; } },
  { rule: 'commands over their count', expect: 'refuse', mutate: (d) => { comp(d).commands = Array.from({ length: 21 }, () => 'run'); } },
  { rule: 'a command over its length', expect: 'refuse', mutate: (d) => { comp(d).commands = ['c'.repeat(401)]; } },

  { rule: 'components over the ten-component ceiling', expect: 'refuse', versions: from(4), mutate: (d) => withComponents(d, 11) },
  { rule: 'components at the ten-component ceiling', expect: 'accept', versions: from(4), mutate: (d) => withComponents(d, 10) },
  { rule: 'six components before the ten-component height', expect: 'refuse', versions: from(4), heights: [COMPOSE_GATE[0]], mutate: (d) => withComponents(d, 6) },
  { rule: 'six components at the ten-component height', expect: 'accept', versions: from(4), heights: [COMPOSE_GATE[1]], mutate: (d) => withComponents(d, 6) },
  { rule: 'component name over its length', expect: 'refuse', versions: from(4), mutate: (d) => { componentAt(d, 0).name = 'a'.repeat(d.version === 8 ? 64 : 33); } },
  { rule: 'component name with a hyphen', expect: 'refuse', versions: from(4), mutate: (d) => { componentAt(d, 0).name = 'web-1'; } },
  { rule: 'component name starting with zel', expect: 'refuse', versions: from(4), mutate: (d) => { componentAt(d, 0).name = 'zelweb'; } },
  { rule: 'component description over its length', expect: 'refuse', versions: from(4), mutate: (d) => { componentAt(d, 0).description = 'a'.repeat(257); } },

  { rule: 'instances over the maximum', expect: 'refuse', versions: from(3), mutate: (d) => { d.instances = 101; } },
  { rule: 'instances at the maximum', expect: 'accept', versions: from(3), mutate: (d) => { d.instances = 100; } },
  { rule: 'two instances', expect: 'refuse', versions: (v) => v >= 3 && v <= 7, mutate: (d) => { d.instances = 2; } },
  { rule: 'v8 single instance before the single-instance height', expect: 'refuse', versions: (v) => v === 8, heights: [INSTANCE_GATE[0]], mutate: (d) => { d.instances = 1; } },
  { rule: 'v8 single instance at the single-instance height', expect: 'accept', versions: (v) => v === 8, heights: [INSTANCE_GATE[1]], mutate: (d) => { d.instances = 1; } },

  { rule: 'contacts over their count', expect: 'refuse', versions: from(5), mutate: (d) => { d.contacts = Array.from({ length: 6 }, () => 'a@b.c'); } },
  { rule: 'a contact over its length', expect: 'refuse', versions: from(5), mutate: (d) => { d.contacts = ['a'.repeat(76)]; } },
  { rule: 'a contact at its length', expect: 'accept', versions: from(5), mutate: (d) => { d.contacts = ['a'.repeat(75)]; } },
  { rule: 'geolocation over its count', expect: 'refuse', versions: from(5), mutate: (d) => { d.geolocation = Array.from({ length: 11 }, () => 'acEU'); } },
  { rule: 'a geolocation entry over its length', expect: 'refuse', versions: from(5), mutate: (d) => { d.geolocation = ['a'.repeat(51)]; } },

  { rule: 'expire over the post-fork ceiling', expect: 'refuse', versions: from(6), heights: [2_500_000], mutate: (d) => { d.expire = 1_056_001; } },
  { rule: 'expire at the post-fork ceiling', expect: 'accept', versions: from(6), heights: [2_500_000], mutate: (d) => { d.expire = 1_056_000; } },
  { rule: 'expire over the pre-fork ceiling', expect: 'refuse', versions: from(6), heights: [1_700_000], mutate: (d) => { d.expire = 264_001; } },
  { rule: 'expire at the pre-fork ceiling', expect: 'accept', versions: from(6), heights: [1_700_000], mutate: (d) => { d.expire = 264_000; } },
  { rule: 'expire not a multiple of 1000, while required', expect: 'refuse', versions: from(6), heights: [1_624_999], mutate: (d) => { d.expire = 5500; } },
  { rule: 'expire not a multiple of 1000, once not required', expect: 'accept', versions: from(6), heights: [1_625_000], mutate: (d) => { d.expire = 5500; } },
  { rule: 'expire below the week-long floor', expect: 'refuse', versions: from(6), heights: [1_630_039], mutate: (d) => { d.expire = 4000; } },
  { rule: 'expire below the 100-block floor', expect: 'refuse', versions: from(6), heights: [1_630_040], mutate: (d) => { d.expire = 99; } },
  { rule: 'expire at the 100-block floor', expect: 'accept', versions: from(6), heights: [1_630_040], mutate: (d) => { d.expire = 100; } },
  { rule: 'expire of zero', expect: 'refuse', versions: from(6), heights: [2_500_000], mutate: (d) => { d.expire = 0; } },
  { rule: 'expire of one block', expect: 'accept', versions: from(6), heights: [2_500_000], mutate: (d) => { d.expire = 1; } },

  { rule: 'v7 nodes over their count', expect: 'refuse', versions: (v) => v === 7, mutate: (d) => { d.nodes = Array.from({ length: 121 }, (_, i) => `node${i}`); } },
  { rule: 'v7 nodes at their count', expect: 'accept', versions: (v) => v === 7, mutate: (d) => { d.nodes = Array.from({ length: 120 }, (_, i) => `node${i}`); } },
  { rule: 'a v7 node over its length', expect: 'refuse', versions: (v) => v === 7, mutate: (d) => { d.nodes = ['a'.repeat(71)]; } },
  // A v8 spec selects nodes only sealed, so its node bounds are judged on the sealed view.
  {
    rule: 'v8 nodes over their count on a sealed spec',
    expect: 'refuse',
    versions: (v) => v === 8,
    mutate: (d) => { d.nodes = Array.from({ length: 121 }, (_, i) => `node${i}`); },
    oracleView: (d) => ({ ...d, enterprise: 'sealed' }),
    context: { isPrivate: true },
  },
  {
    rule: 'v8 nodes at their count on a sealed spec',
    expect: 'accept',
    versions: (v) => v === 8,
    mutate: (d) => { d.nodes = Array.from({ length: 120 }, (_, i) => `node${i}`); },
    oracleView: (d) => ({ ...d, enterprise: 'sealed' }),
    context: { isPrivate: true },
  },
  {
    rule: 'a v8 node over its length on a sealed spec',
    expect: 'refuse',
    versions: (v) => v === 8,
    mutate: (d) => { d.nodes = ['a'.repeat(71)]; },
    oracleView: (d) => ({ ...d, enterprise: 'sealed' }),
    context: { isPrivate: true },
  },

  { rule: 'v7 secrets on an app that selects no nodes', expect: 'refuse', versions: (v) => v === 7, mutate: (d) => { d.nodes = []; componentAt(d, 0).secrets = 'x'; } },
  { rule: 'v7 registry credential on an app that selects no nodes', expect: 'refuse', versions: (v) => v === 7, mutate: (d) => { d.nodes = []; componentAt(d, 0).repoauth = 'x'; } },
  { rule: 'v7 secrets over their length on an app that selects nodes', expect: 'refuse', versions: (v) => v === 7, mutate: (d) => { d.nodes = ['node1']; componentAt(d, 0).secrets = 'x'.repeat(15001); } },
  { rule: 'v7 secrets at their length on an app that selects nodes', expect: 'accept', versions: (v) => v === 7, mutate: (d) => { d.nodes = ['node1']; componentAt(d, 0).secrets = 'x'.repeat(15000); } },
  { rule: 'v7 registry credential over its length on an app that selects nodes', expect: 'refuse', versions: (v) => v === 7, mutate: (d) => { d.nodes = ['node1']; componentAt(d, 0).repoauth = 'x'.repeat(15001); } },

  { rule: 'v8 registry credential on a cleartext spec', expect: 'refuse', versions: (v) => v === 8, mutate: (d) => { componentAt(d, 0).repoauth = 'x'; } },
  {
    rule: 'v8 registry credential over its length on a sealed spec',
    expect: 'refuse',
    versions: (v) => v === 8,
    mutate: (d) => { componentAt(d, 0).repoauth = 'x'.repeat(15001); },
    oracleView: (d) => ({ ...d, enterprise: 'sealed' }),
    context: { isPrivate: true },
  },
  {
    rule: 'v8 registry credential at its length on a sealed spec',
    expect: 'accept',
    versions: (v) => v === 8,
    mutate: (d) => { componentAt(d, 0).repoauth = 'x'.repeat(15000); },
    oracleView: (d) => ({ ...d, enterprise: 'sealed' }),
    context: { isPrivate: true },
  },

  { rule: 'three components filling the CPU budget to the last tenth', expect: 'accept', versions: from(4), mutate: (d) => withCpus(d, [4.7, 4.4, 5.9]) },
  { rule: 'three components a tenth over the CPU budget', expect: 'refuse', versions: from(4), mutate: (d) => withCpus(d, [4.7, 4.4, 6.0]) },
  { rule: 'two components filling the RAM budget', expect: 'accept', versions: from(4), mutate: (d) => { if (!withComponents(d, 2)) return false; componentAt(d, 0).ram = 29500; componentAt(d, 1).ram = 29500; return true; } },
  { rule: 'two components a step over the RAM budget', expect: 'refuse', versions: from(4), mutate: (d) => { if (!withComponents(d, 2)) return false; componentAt(d, 0).ram = 29500; componentAt(d, 1).ram = 29600; return true; } },
  { rule: 'a flat cpu at the budget', expect: 'accept', versions: (v) => v <= 3, mutate: (d) => { d.cpu = 15; } },
  { rule: 'a flat cpu a tenth over the budget', expect: 'refuse', versions: (v) => v <= 3, mutate: (d) => { d.cpu = 15.1; } },
  { rule: 'a flat cpu off the tenth grid', expect: 'refuse', versions: (v) => v <= 3, mutate: (d) => { d.cpu = 0.25; } },
  { rule: 'a flat ram off its step', expect: 'refuse', versions: (v) => v <= 3, mutate: (d) => { d.ram = 512; } },
  { rule: 'a flat hdd that is not whole', expect: 'refuse', versions: (v) => v <= 3, mutate: (d) => { d.hdd = 10.5; } },
  { rule: 'a compose component cpu off the tenth grid', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).cpu = 0.25; } },
  { rule: 'a compose component ram off its step', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).ram = 512; } },
  { rule: 'a compose component hdd that is not whole', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).hdd = 10.5; } },
  { rule: 'a compose component cpu with a fourth decimal', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).cpu = 0.1235; } },
  { rule: 'a compose component ram that is not whole', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).ram = 100.5; } },
  { rule: 'a compose component cpu with more decimals than the network admits', expect: 'refuse', versions: from(4), mutate: (d) => { componentAt(d, 0).cpu = 0.123456789; } },
  { rule: 'a compose component alone over the CPU budget', expect: 'refuse', versions: from(4), mutate: (d) => { componentAt(d, 0).cpu = 15.1; } },
  { rule: 'a compose component cpu below a tenth', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).cpu = 0.05; } },
  { rule: 'a compose component ram below 100 MB', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).ram = 50; } },
  { rule: 'a compose component hdd of 0', expect: 'accept', versions: from(4), mutate: (d) => { componentAt(d, 0).hdd = 0; } },
  { rule: 'three components off the grid filling the CPU budget', expect: 'refuse', versions: from(4), mutate: (d) => withCpus(d, [0.1, 0.18, 14.72]) },

  { rule: 'a flat host port claimed twice', expect: 'refuse', versions: (v) => v === 2 || v === 3, mutate: (d) => { if (!withPorts(d, 2)) return false; d.ports = strPorts(d) ? ['31000', '31000'] : [31000, 31000]; return true; } },
  { rule: 'two distinct flat host ports', expect: 'accept', versions: (v) => v === 2 || v === 3, mutate: (d) => withPorts(d, 2) },
  { rule: 'a compose host port claimed twice in one component', expect: 'refuse', versions: from(4), mutate: (d) => { if (!withPorts(d, 2)) return false; comp(d).ports = [31000, 31000]; return true; } },
  { rule: 'a host port claimed by two components', expect: 'refuse', versions: from(4), mutate: (d) => { if (!withComponents(d, 2)) return false; componentAt(d, 1).ports = [31000]; return true; } },

  { rule: 'v8 spec stating enterprise: false', expect: 'accept', versions: (v) => v === 8, mutate: (d) => { d.enterprise = false; } },
  { rule: 'v8 spec without an enterprise field', expect: 'refuse', versions: (v) => v === 8, mutate: (d) => { delete d.enterprise; } },
  { rule: 'v8 spec with enterprise null', expect: 'refuse', versions: (v) => v === 8, mutate: (d) => { d.enterprise = null; } },
  { rule: 'cleartext v8 spec selecting nodes', expect: 'refuse', versions: (v) => v === 8, mutate: (d) => { d.nodes = ['1.2.3.4']; } },
  {
    rule: 'sealed v8 spec selecting nodes',
    expect: 'accept',
    versions: (v) => v === 8,
    mutate: (d) => { d.nodes = ['1.2.3.4']; },
    oracleView: (d) => ({ ...d, enterprise: 'sealed' }),
    context: { isPrivate: true },
  },
];

/**
 * Where the library answers differently on purpose. `libraryRefuses` is the
 * library's verdict where the network's is the row's `expect`.
 * @type {LegacyRuleDivergence[]}
 */
export const LEGACY_RULE_DIVERGENCES = [
  {
    rule: 'v8 registry credential on a cleartext spec',
    doors: ['deserialize'],
    libraryRefuses: false,
    why: 'a publishing rule, judged at the submission door only as v9 judges imageAuth: reading a document does not unpublish it',
  },
  {
    rule: 'v8 spec without an enterprise field',
    doors: ['deserialize'],
    libraryRefuses: false,
    why: 'a publishing rule, judged at the submission door only: the inside of a sealed app carries no sentinel and opens through this door',
  },
  {
    rule: 'v8 spec with enterprise null',
    doors: ['deserialize'],
    libraryRefuses: false,
    why: 'a publishing rule, judged at the submission door only: the inside of a sealed app carries no sentinel and opens through this door',
  },
  {
    rule: 'cleartext v8 spec selecting nodes',
    doors: ['deserialize'],
    libraryRefuses: false,
    why: 'a publishing rule, judged at the submission door only: the inside of a sealed app carries its selected nodes and no sentinel, and opens through this door',
  },
  {
    rule: 'v8 spec stating enterprise: false',
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the field is a string. The network admits a boolean and documents on chain carry one, so the read door opens them; a registration states the empty string.',
  },
  {
    rule: 'a compose component cpu with a fourth decimal',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'a registration states cpu to a thousandth of a core, ram in whole megabytes and hdd in whole gigabytes. The network admits eight decimals on any of them.',
  },
  {
    rule: 'a compose component ram that is not whole',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'a registration states cpu to a thousandth of a core, ram in whole megabytes and hdd in whole gigabytes. The network admits eight decimals on any of them.',
  },
  {
    rule: 'a compose component hdd that is not whole',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'a registration states cpu to a thousandth of a core, ram in whole megabytes and hdd in whole gigabytes. The network admits eight decimals on any of them.',
  },
  {
    rule: 'a compose component cpu with more decimals than the network admits',
    versions: from(4),
    doors: ['deserialize'],
    libraryRefuses: false,
    why: 'the read door holds a compose component to nothing but the totals; a value with nine decimals is refused by every node and never reaches the chain.',
  },
  {
    rule: 'a compose component cpu below a tenth',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the floor every flat document has, held on a compose component too: a registration states at least a tenth of a core, 100 MB and 1 GB per component. The network holds a compose component to no floor.',
  },
  {
    rule: 'a compose component ram below 100 MB',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the floor every flat document has, held on a compose component too: a registration states at least a tenth of a core, 100 MB and 1 GB per component. The network holds a compose component to no floor.',
  },
  {
    rule: 'a compose component hdd of 0',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the floor every flat document has, held on a compose component too: a registration states at least a tenth of a core, 100 MB and 1 GB per component. The network holds a compose component to no floor.',
  },
  {
    rule: 'three components off the grid filling the CPU budget',
    versions: from(4),
    doors: ['deserialize', 'fromSubmission'],
    libraryRefuses: false,
    why: 'the model adds whole units and 0.1 + 0.18 + 14.72 cores is the budget exactly; the network adds tenths as floats and lands a rounding error over it.',
  },
  {
    rule: 'a mount segment with whitespace at an end',
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the released mount parser reads a segment as written and never creates the container; this library reads it trimmed and the node installs the app. The door refuses a new one so no app is written in a form half the fleet cannot run.',
  },
  {
    rule: 'a mount string that is only whitespace',
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the same: released reads it as a mount and fails to create the container, this library reads it as the default mount.',
  },
  {
    rule: 'a primary mount with two sync flags',
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'one flag, one meaning: the released parser collects every letter and keeps only the strongest, so a combination says nothing a single flag does not, and the released door never reads the string at all. Nothing on chain carries one.',
  },
  {
    rule: 'a mount of a component listed later',
    versions: from(4),
    doors: ['fromSubmission'],
    libraryRefuses: true,
    why: 'the released parser admits the reference and its install refuses it on every node, with the message this library gives at the door ("Component 0 cannot reference component 1").',
  },
  {
    rule: 'container port 0',
    versions: (v) => v >= 2,
    doors: ['deserialize', 'fromSubmission'],
    libraryRefuses: true,
    why: '0 is not a port. Every version bounds a container port at 1; the network admits 0 on every version but v1, where only its formatter refuses it.',
  },
];

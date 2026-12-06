/**
 * The restriction rules the network holds a legacy document to, pinned by code
 * and path at both doors of every v1-v8 class.
 *
 * Every rule gets a document one past its bound refused, and one at its bound
 * accepted, through `deserialize` (the document's own height) and through
 * `fromSubmission` (the height in its context). A rule the network gates by
 * height gets a row either side of the gate. The heights and bounds are
 * written as numbers here on purpose: a test that read them off the constants
 * it checks would agree with any value.
 *
 * Agreement with the network is a separate question, answered by comparing a
 * FluxOS release's verdicts with this library's over the rule table
 * (`@runonflux/flux-spec-backend/testing`, LEGACY_RULE_ROWS).
 */

import { assert, expect } from 'chai';
import {
  ValidationError, CODES, ValidationPurpose, Chain, OpenedSpec,
} from '@runonflux/flux-spec';
import {
  FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4,
  FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8,
} from '../../src/index.js';

const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
// A current-era height: past the single-instance gate, the last one any frozen
// version carries.
const NOW = 2_500_000;

/**
 * A v1-v8 document as a case mutates it: any field, of any type.
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {compose?: import('@runonflux/flux-spec').SpecBlob[]}} LegacyDoc
 */

/**
 * A legacy spec class, read for its three doors.
 * @typedef {{
 *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain, height?: number}): unknown,
 *   fromPrivateSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain, height?: number}): unknown,
 * }} LegacyDoors
 */

/**
 * One rule a version is held to: the mutation, and the refusal or acceptance it earns.
 * @typedef {{
 *   name: string, mutate: (d: LegacyDoc) => void, code?: string, path?: Array<string|number>,
 *   accepted?: boolean, height?: number, noValue?: boolean, context?: {isPrivate?: boolean},
 * }} RestrictionCase
 */

/** @type {Array<[number, LegacyDoors]>} */
const CLASS_ENTRIES = [
  [1, FluxAppSpecV1],
  [2, FluxAppSpecV2],
  [3, FluxAppSpecV3],
  [4, FluxAppSpecV4],
  [5, FluxAppSpecV5],
  [6, FluxAppSpecV6],
  [7, FluxAppSpecV7],
  [8, FluxAppSpecV8],
];
const CLASSES = new Map(CLASS_ENTRIES);

/**
 * The first component of a compose document.
 * @param {LegacyDoc} doc
 */
function firstComponent(doc) {
  const component = doc.compose?.[0];
  assert.exists(component, 'the document has a component');
  return component;
}

const flatContainer = () => ({
  repotag: 'nginx:latest',
  enviromentParameters: [],
  commands: [],
  containerData: '/data',
  cpu: 0.5,
  ram: 500,
  hdd: 5,
});

/**
 * @param {string} [name]
 * @param {number} [port]
 */
const component = (name = 'web', port = 31000) => ({
  name,
  description: 'c',
  repotag: 'nginx:latest',
  ports: [port],
  domains: [''],
  environmentParameters: [],
  commands: [],
  containerPorts: [80],
  containerData: '/data',
  cpu: 0.5,
  ram: 500,
  hdd: 5,
});

/**
 * A minimal document every door of the version accepts.
 * @param {number} v
 * @returns {LegacyDoc}
 */
function minimal(v) {
  const common = { description: 'd', owner: OWNER };
  switch (v) {
    case 1: return {
      version: 1, name: 'appone', ...common, ...flatContainer(), port: 31000, containerPort: 80,
    };
    case 2: return {
      version: 2, name: 'apptwo', ...common, ...flatContainer(), ports: ['31000'], domains: [''], containerPorts: ['80'],
    };
    case 3: return { ...minimal(2), version: 3, name: 'appthree', instances: 3 };
    case 4: return {
      version: 4, name: 'appfour', ...common, compose: [component()], instances: 3,
    };
    case 5: return {
      ...minimal(4), version: 5, name: 'appfive', contacts: [], geolocation: [],
    };
    case 6: return { ...minimal(5), version: 6, name: 'appsix', expire: 22000 };
    case 7: return {
      ...minimal(6), version: 7, name: 'appseven', nodes: [], staticip: false, compose: [{ ...component(), repoauth: '', secrets: '' }],
    };
    case 8: return {
      ...minimal(6), version: 8, name: 'appeight', nodes: [], staticip: false, enterprise: '', compose: [{ ...component(), repoauth: '' }],
    };
    default: throw new Error(`no minimal v${v}`);
  }
}

/**
 * The entries a door refused with, or null when it accepted.
 * @param {() => unknown} run
 * @returns {import('@runonflux/flux-spec').ErrorEntry[]|null}
 */
function errorsAt(run) {
  try {
    run();
    return null;
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    return err.errors;
  }
}

/**
 * @param {LegacyDoors} Cls
 * @param {LegacyDoc} doc
 * @param {number} height
 * @param {{isPrivate?: boolean}} [options]
 */
const atDoors = (Cls, doc, height, { isPrivate = false } = {}) => ({
  deserialize: errorsAt(() => Cls.deserialize({ ...doc, hash: 'h', height }, { chain: Chain.MAIN })),
  fromSubmission: errorsAt(() => (isPrivate ? Cls.fromPrivateSubmission(doc, { chain: Chain.MAIN, height }) : Cls.fromSubmission(doc, { chain: Chain.MAIN, height }))),
});

/**
 * @param {unknown} a
 * @param {unknown} b
 */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Every case a version is held to.
 * @param {number} v
 * @returns {RestrictionCase[]}
 */
function casesFor(v) {
  const flat = v <= 3;
  /** @param {LegacyDoc} doc */
  const comp = (doc) => (flat ? doc : firstComponent(doc));
  // A compose component is addressed by its index in the owner's order.
  // A component is addressed by its name, and by its position for an entry
  // about the name itself.
  /**
   * @param {...(string|number)} rest
   * @returns {Array<string|number>}
   */
  const at = (...rest) => {
    if (flat) return rest;
    const { name } = firstComponent(minimal(v));
    if (typeof name !== 'string') throw new TypeError('the minimal component is named');
    return ['compose', rest[0] === 'name' ? 0 : name, ...rest];
  };
  const envKey = flat ? 'enviromentParameters' : 'environmentParameters';
  const strPorts = v === 2 || v === 3;
  const nameMax = v === 8 ? 63 : 32;
  // A cleartext v8 spec selects no nodes, so its node bounds are judged on a private one.
  const sealed = v === 8 ? { context: { isPrivate: true } } : {};
  /** @type {RestrictionCase[]} */
  const cases = [];
  /**
   * @param {string} name
   * @param {(d: LegacyDoc) => void} mutate
   * @param {string} code
   * @param {Array<string|number>} path
   * @param {Partial<RestrictionCase>} [opts]
   */
  const refuse = (name, mutate, code, path, opts = {}) => cases.push({
    name, mutate, code, path, ...opts,
  });
  /**
   * @param {string} name
   * @param {(d: LegacyDoc) => void} mutate
   * @param {Partial<RestrictionCase>} [opts]
   */
  const accept = (name, mutate, opts = {}) => cases.push({ name, mutate, accepted: true, ...opts });

  // ── name and description ────────────────────────────────────────────
  refuse(`a name of ${nameMax + 1} characters`, (d) => { d.name = 'a'.repeat(nameMax + 1); }, CODES.OUT_OF_RANGE, ['name']);
  accept(`a name of ${nameMax} characters`, (d) => { d.name = 'a'.repeat(nameMax); });
  refuse('a name with an underscore', (d) => { d.name = 'my_app'; }, CODES.INVALID_VALUE, ['name']);
  if (v === 8) {
    accept('a name with an internal hyphen', (d) => { d.name = 'my-app'; });
    refuse('a name with a trailing hyphen', (d) => { d.name = 'myapp-'; }, CODES.INVALID_VALUE, ['name']);
  } else {
    refuse('a name with a hyphen', (d) => { d.name = 'my-app'; }, CODES.INVALID_VALUE, ['name']);
  }
  refuse('a name starting with zel', (d) => { d.name = 'zelapp'; }, CODES.RESERVED_NAME, ['name']);
  if (strPorts) {
    refuse('a host port claimed twice', (d) => { d.ports = ['31000', '31000']; d.containerPorts = ['80', '443']; d.domains = ['', '']; }, CODES.DUPLICATE_VALUE, ['ports']);
    accept('two distinct host ports', (d) => { d.ports = ['31000', '31001']; d.containerPorts = ['80', '443']; d.domains = ['', '']; });
  }
  refuse('a name starting with flux', (d) => { d.name = 'fluxapp'; }, CODES.RESERVED_NAME, ['name']);
  refuse('the name watchtower in any case', (d) => { d.name = 'WatchTower'; }, CODES.RESERVED_NAME, ['name']);
  accept('a reserved prefix in another case', (d) => { d.name = 'Zelapp'; });
  refuse('a description of 257 characters', (d) => { d.description = 'a'.repeat(257); }, CODES.OUT_OF_RANGE, ['description'], { noValue: true });
  accept('a description of 256 characters', (d) => { d.description = 'a'.repeat(256); });

  // ── host ports ──────────────────────────────────────────────────────
  /**
   * @param {LegacyDoc} d
   * @param {number} port
   */
  const setHostPort = (d, port) => {
    if (v === 1) d.port = port;
    else if (flat) d.ports = [String(port)];
    else firstComponent(d).ports = [port];
  };
  const hostPortPath = v === 1 ? ['port'] : at('ports', 0);
  refuse('a host port below the legacy range, before the range opened', (d) => setHostPort(d, 30999), CODES.OUT_OF_RANGE, hostPortPath, { height: 1_419_999 });
  accept('a host port below the legacy range, once the range opened', (d) => setHostPort(d, 30999), { height: 1_420_000 });
  refuse('a host port above the legacy range, before the range opened', (d) => setHostPort(d, 40000), CODES.OUT_OF_RANGE, hostPortPath, { height: 1_419_999 });
  accept('a host port above the legacy range, once the range opened', (d) => setHostPort(d, 40000), { height: 1_420_000 });
  refuse('a host port the platform reserves', (d) => setHostPort(d, 22), CODES.RESERVED_NAME, hostPortPath);
  refuse('a host port inside a reserved range', (d) => setHostPort(d, 16150), CODES.RESERVED_NAME, hostPortPath);
  if (flat) {
    // The compose versions bound these in validateCompose before any rule here runs.
    refuse('host port 0', (d) => setHostPort(d, 0), CODES.OUT_OF_RANGE, hostPortPath);
    refuse('host port 65536', (d) => setHostPort(d, 65536), CODES.OUT_OF_RANGE, hostPortPath);
  }
  if (v === 1) {
    refuse('container port -1', (d) => { d.containerPort = -1; }, CODES.OUT_OF_RANGE, ['containerPort']);
    refuse('container port 65536', (d) => { d.containerPort = 65536; }, CODES.OUT_OF_RANGE, ['containerPort']);
    refuse('container port 0', (d) => { d.containerPort = 0; }, CODES.OUT_OF_RANGE, ['containerPort']);
  }
  if (strPorts) {
    refuse('container port 65536', (d) => { d.containerPorts = ['65536']; }, CODES.OUT_OF_RANGE, ['containerPorts', 0]);
    refuse('container port 0', (d) => { d.containerPorts = ['0']; }, CODES.OUT_OF_RANGE, ['containerPorts', 0]);
  }
  if (v >= 2) {
    /**
     * @param {LegacyDoc} d
     * @param {number} n
     */
    const withPorts = (d, n) => {
      const c = comp(d);
      const ports = Array.from({ length: n }, (_, i) => 31000 + i);
      c.ports = strPorts ? ports.map(String) : ports;
      c.containerPorts = ports.map(() => (strPorts ? '80' : 80));
      c.domains = ports.map(() => '');
    };
    refuse('six host ports', (d) => withPorts(d, 6), CODES.OUT_OF_RANGE, at('ports'));
    accept('five host ports', (d) => withPorts(d, 5));
    refuse('a container port list that does not pair with the host ports', (d) => {
      comp(d).containerPorts = strPorts ? ['80', '81'] : [80, 81];
    }, CODES.INVALID_VALUE, at('containerPorts'));
    refuse('a domain list that does not pair with the host ports', (d) => {
      comp(d).domains = ['', ''];
    }, CODES.INVALID_VALUE, at('domains'));
    refuse('a domain of 254 characters', (d) => { comp(d).domains = ['a'.repeat(254)]; }, CODES.OUT_OF_RANGE, at('domains', 0));
    accept('a domain of 253 characters', (d) => { comp(d).domains = ['a'.repeat(253)]; });
  }

  // ── the container ───────────────────────────────────────────────────
  refuse('a repotag of 201 characters', (d) => { comp(d).repotag = 'a'.repeat(201); }, CODES.OUT_OF_RANGE, at('repotag'));
  accept('a repotag of 200 characters', (d) => { comp(d).repotag = 'a'.repeat(200); });
  refuse('container data of one character', (d) => { comp(d).containerData = '/'; }, CODES.OUT_OF_RANGE, at('containerData'));
  refuse('container data of 201 characters', (d) => { comp(d).containerData = `/${'a'.repeat(200)}`; }, CODES.OUT_OF_RANGE, at('containerData'));
  accept('container data of 200 characters', (d) => { comp(d).containerData = `/${'a'.repeat(199)}`; });
  refuse('21 environment entries', (d) => {
    comp(d)[envKey] = Array.from({ length: 21 }, (_, i) => `K${i}=v`);
  }, CODES.OUT_OF_RANGE, at(envKey));
  accept('20 environment entries', (d) => {
    comp(d)[envKey] = Array.from({ length: 20 }, (_, i) => `K${i}=v`);
  });
  refuse('an environment entry of 401 characters', (d) => {
    comp(d)[envKey] = [`K=${'v'.repeat(399)}`];
  }, CODES.OUT_OF_RANGE, at(envKey, 0), { noValue: true });
  accept('an environment entry of 400 characters', (d) => {
    comp(d)[envKey] = [`K=${'v'.repeat(398)}`];
  });
  refuse('21 commands', (d) => {
    comp(d).commands = Array.from({ length: 21 }, () => 'run');
  }, CODES.OUT_OF_RANGE, at('commands'));
  refuse('a command of 401 characters', (d) => {
    comp(d).commands = ['c'.repeat(401)];
  }, CODES.OUT_OF_RANGE, at('commands', 0), { noValue: true });

  // ── the compose ─────────────────────────────────────────────────────
  if (v >= 4) {
    /**
     * @param {LegacyDoc} d
     * @param {number} n
     */
    const withComponents = (d, n) => {
      const first = firstComponent(d);
      d.compose = Array.from({ length: n }, (_, i) => ({ ...first, name: `web${i}`, ports: [31000 + i] }));
    };
    refuse('11 components', (d) => withComponents(d, 11), CODES.OUT_OF_RANGE, ['compose']);
    accept('10 components', (d) => withComponents(d, 10));
    refuse('six components before the ten-component height', (d) => withComponents(d, 6), CODES.OUT_OF_RANGE, ['compose'], { height: 1_299_999 });
    accept('six components at the ten-component height', (d) => withComponents(d, 6), { height: 1_300_000 });
    accept('five components before the ten-component height', (d) => withComponents(d, 5), { height: 1_299_999 });
    const long = 'a'.repeat(nameMax + 1);
    refuse(`a component name of ${nameMax + 1} characters`, (d) => { firstComponent(d).name = long; }, CODES.OUT_OF_RANGE, ['compose', 0, 'name']);
    accept(`a component name of ${nameMax} characters`, (d) => { firstComponent(d).name = 'a'.repeat(nameMax); });
    // The legacy charset, at every version: v8 widened the app name only.
    refuse('a component name with a hyphen', (d) => { firstComponent(d).name = 'web-1'; }, CODES.INVALID_VALUE, ['compose', 0, 'name']);
    refuse('a component name starting with zel', (d) => { firstComponent(d).name = 'zelweb'; }, CODES.RESERVED_NAME, ['compose', 0, 'name']);
    refuse('a component name starting with flux', (d) => { firstComponent(d).name = 'fluxweb'; }, CODES.RESERVED_NAME, ['compose', 0, 'name']);
    refuse('a component description of 257 characters', (d) => { firstComponent(d).description = 'a'.repeat(257); }, CODES.OUT_OF_RANGE, at('description'), { noValue: true });
  }

  // ── instances ───────────────────────────────────────────────────────
  if (v >= 3) {
    refuse('101 instances', (d) => { d.instances = 101; }, CODES.OUT_OF_RANGE, ['instances']);
    accept('100 instances', (d) => { d.instances = 100; });
    if (v === 8) {
      refuse('one instance before the single-instance height', (d) => { d.instances = 1; }, CODES.OUT_OF_RANGE, ['instances'], { height: 2_176_518 });
      accept('one instance at the single-instance height', (d) => { d.instances = 1; }, { height: 2_176_519 });
    } else {
      refuse('two instances', (d) => { d.instances = 2; }, CODES.OUT_OF_RANGE, ['instances']);
      accept('three instances', (d) => { d.instances = 3; });
    }
  }

  // ── contacts and geolocation ────────────────────────────────────────
  if (v >= 5) {
    refuse('six contacts', (d) => { d.contacts = Array.from({ length: 6 }, () => 'a@b.c'); }, CODES.OUT_OF_RANGE, ['contacts']);
    accept('five contacts', (d) => { d.contacts = Array.from({ length: 5 }, () => 'a@b.c'); });
    refuse('a contact of 76 characters', (d) => { d.contacts = ['a'.repeat(76)]; }, CODES.OUT_OF_RANGE, ['contacts', 0], { noValue: true });
    accept('a contact of 75 characters', (d) => { d.contacts = ['a'.repeat(75)]; });
    refuse('11 geolocation entries', (d) => { d.geolocation = Array.from({ length: 11 }, () => 'acEU'); }, CODES.OUT_OF_RANGE, ['geolocation']);
    accept('10 geolocation entries', (d) => { d.geolocation = Array.from({ length: 10 }, () => 'acEU'); });
    refuse('a geolocation entry of 51 characters', (d) => { d.geolocation = ['a'.repeat(51)]; }, CODES.OUT_OF_RANGE, ['geolocation', 0]);
    accept('a geolocation entry of 50 characters', (d) => { d.geolocation = ['a'.repeat(50)]; });
  }

  // ── expire ──────────────────────────────────────────────────────────
  if (v >= 6) {
    refuse('an expire above the post-fork ceiling', (d) => { d.expire = 1_056_001; }, CODES.OUT_OF_RANGE, ['expire']);
    accept('an expire at the post-fork ceiling', (d) => { d.expire = 1_056_000; });
    refuse('an expire above the pre-fork ceiling, before the fork', (d) => { d.expire = 264_001; }, CODES.OUT_OF_RANGE, ['expire'], { height: 1_700_000 });
    accept('an expire at the pre-fork ceiling, before the fork', (d) => { d.expire = 264_000; }, { height: 1_700_000 });
    refuse('an expire that is not a multiple of 1000, while that was required', (d) => { d.expire = 5500; }, CODES.OUT_OF_RANGE, ['expire'], { height: 1_624_999 });
    accept('an expire that is not a multiple of 1000, once it was not', (d) => { d.expire = 5500; }, { height: 1_625_000 });
    refuse('an expire below the week-long floor', (d) => { d.expire = 4000; }, CODES.OUT_OF_RANGE, ['expire'], { height: 1_630_039 });
    refuse('an expire below the 100-block floor', (d) => { d.expire = 99; }, CODES.OUT_OF_RANGE, ['expire'], { height: 1_630_040 });
    accept('an expire at the 100-block floor', (d) => { d.expire = 100; }, { height: 1_630_040 });
    refuse('an expire below the one-block floor', (d) => { d.expire = 0; }, CODES.OUT_OF_RANGE, ['expire'], { height: 1_964_447 });
    accept('an expire at the one-block floor', (d) => { d.expire = 1; }, { height: 1_964_447 });
  }

  // ── nodes ───────────────────────────────────────────────────────────
  if (v >= 7) {
    refuse('121 nodes', (d) => { d.nodes = Array.from({ length: 121 }, (_, i) => `node${i}`); }, CODES.OUT_OF_RANGE, ['nodes'], sealed);
    accept('120 nodes', (d) => { d.nodes = Array.from({ length: 120 }, (_, i) => `node${i}`); }, sealed);
    refuse('a node of 71 characters', (d) => { d.nodes = ['a'.repeat(71)]; }, CODES.OUT_OF_RANGE, ['nodes', 0], sealed);
    accept('a node of 70 characters', (d) => { d.nodes = ['a'.repeat(70)]; }, sealed);
  }

  // ── v7 secrets and registry credential: encrypted to the selected nodes ──
  if (v === 7) {
    refuse('secrets on an app that selects no nodes', (d) => { firstComponent(d).secrets = 'x'; }, CODES.UNSUPPORTED_COMBINATION, at('secrets'), { noValue: true });
    refuse('a registry credential on an app that selects no nodes', (d) => { firstComponent(d).repoauth = 'x'; }, CODES.UNSUPPORTED_COMBINATION, at('repoauth'), { noValue: true });
    refuse('secrets of 15,001 characters on an app that selects nodes', (d) => {
      d.nodes = ['node1']; firstComponent(d).secrets = 'x'.repeat(15001);
    }, CODES.OUT_OF_RANGE, at('secrets'), { noValue: true });
    accept('secrets of 15,000 characters on an app that selects nodes', (d) => {
      d.nodes = ['node1']; firstComponent(d).secrets = 'x'.repeat(15000);
    });
    refuse('a registry credential of 15,001 characters on an app that selects nodes', (d) => {
      d.nodes = ['node1']; firstComponent(d).repoauth = 'x'.repeat(15001);
    }, CODES.OUT_OF_RANGE, at('repoauth'), { noValue: true });
  }

  // ── v8 registry credential: bounded on the component, at both doors ──
  if (v === 8) {
    refuse('a registry credential of 15,001 characters', (d) => {
      firstComponent(d).repoauth = 'x'.repeat(15001);
    }, CODES.OUT_OF_RANGE, at('repoauth'), { noValue: true, context: { isPrivate: true } });
    accept('a registry credential of 15,000 characters, on a private spec', (d) => {
      firstComponent(d).repoauth = 'x'.repeat(15000);
    }, { context: { isPrivate: true } });
  }

  return cases;
}

/** @type {Array<'deserialize'|'fromSubmission'>} */
const DOORS = ['deserialize', 'fromSubmission'];

for (const v of [1, 2, 3, 4, 5, 6, 7, 8]) {
  const Cls = CLASSES.get(v);
  assert.exists(Cls, `a class for v${v}`);
  describe(`FluxAppSpecV${v} restrictions`, () => {
    it('accepts the minimal document at both doors, so the refusals below are about the rule', () => {
      const doors = atDoors(Cls, minimal(v), NOW);
      expect(doors.deserialize, 'deserialize').to.equal(null);
      expect(doors.fromSubmission, 'fromSubmission').to.equal(null);
    });

    for (const c of casesFor(v)) {
      const height = c.height ?? NOW;
      it(`${c.accepted ? 'accepts' : 'refuses'} ${c.name}${c.height ? ` at height ${c.height}` : ''}`, () => {
        const doc = minimal(v);
        c.mutate(doc);
        const doors = atDoors(Cls, doc, height, c.context);
        for (const door of DOORS) {
          const errors = doors[door];
          if (c.accepted) {
            expect(errors, `${door} refused: ${JSON.stringify(errors)}`).to.equal(null);
            continue;
          }
          assert.isNotNull(errors, `${door} accepted`);
          const entry = errors.find((e) => e.code === c.code && same(e.path, c.path));
          assert.isDefined(entry, `${door} gave ${JSON.stringify(errors.map((e) => [e.code, e.path]))}, wanted ${c.code} at ${JSON.stringify(c.path)}`);
          if (c.noValue) {
            expect(entry, `${door} echoed the value`).to.not.have.property('value');
          }
        }
      });
    }
  });
}

describe('a v8 registry credential on a cleartext spec', () => {
  const withCredential = () => {
    const doc = minimal(8);
    firstComponent(doc).repoauth = 'registry-token';
    return doc;
  };

  it('is refused on a registration, with the code that names the cure', () => {
    const errors = errorsAt(() => FluxAppSpecV8.fromSubmission(withCredential(), { chain: Chain.MAIN, height: NOW }));
    assert.isNotNull(errors);
    const entry = errors.find((e) => e.code === CODES.ENCRYPTION_REQUIRED);
    expect(entry?.path).to.deep.equal(['compose', firstComponent(minimal(8)).name, 'repoauth']);
    expect(entry).to.not.have.property('value');
  });

  it('is accepted on a private registration', () => {
    expect(errorsAt(() => FluxAppSpecV8.fromPrivateSubmission(withCredential(), { chain: Chain.MAIN, height: NOW }))).to.equal(null);
  });

  it('is accepted for a session, which broadcasts nothing', () => {
    expect(errorsAt(() => FluxAppSpecV8.fromSubmission(withCredential(), { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION }))).to.equal(null);
  });

  it('is accepted on a read: refusing to parse a document does not unpublish it', () => {
    expect(errorsAt(() => FluxAppSpecV8.deserialize({ ...withCredential(), hash: 'h', height: NOW }, { chain: Chain.MAIN }))).to.equal(null);
  });

  it('refuses an unknown purpose rather than treating it as a weaker question', () => {
    const errors = errorsAt(() => FluxAppSpecV8.fromSubmission(withCredential(), { chain: Chain.MAIN, purpose: 'nonsense' }));
    expect(errors?.map((e) => e.code)).to.deep.equal([CODES.UNKNOWN_VALIDATION_PURPOSE]);
  });
});

describe('a cleartext v8 registration states enterprise as the empty string and selects no nodes', () => {
  const unstated = () => {
    const doc = minimal(8);
    delete doc.enterprise;
    return doc;
  };
  const selecting = () => ({ ...minimal(8), nodes: ['1.2.3.4'] });

  it('is refused without the field, and the entry names the type', () => {
    const errors = errorsAt(() => FluxAppSpecV8.fromSubmission(unstated(), { chain: Chain.MAIN, height: NOW }));
    assert.isNotNull(errors);
    const entry = errors.find((e) => e.code === CODES.MISSING_FIELD);
    expect(entry?.path).to.deep.equal(['enterprise']);
    expect(entry?.meta?.['expected']).to.equal('string');
  });

  it('is refused with the field null', () => {
    const errors = errorsAt(() => FluxAppSpecV8.fromSubmission({ ...minimal(8), enterprise: null }, { chain: Chain.MAIN, height: NOW }));
    assert.isNotNull(errors);
    expect(errors.some((e) => e.code === CODES.MISSING_FIELD && e.path[0] === 'enterprise')).to.equal(true);
  });

  it('is refused with the field false: it is a string', () => {
    const errors = errorsAt(() => FluxAppSpecV8.fromSubmission({ ...minimal(8), enterprise: false }, { chain: Chain.MAIN, height: NOW }));
    assert.isNotNull(errors);
    const entry = errors.find((e) => e.code === CODES.WRONG_TYPE);
    expect(entry?.path).to.deep.equal(['enterprise']);
    expect(entry?.meta?.['expected']).to.equal('string');
  });

  it('is accepted with the empty string', () => {
    expect(errorsAt(() => FluxAppSpecV8.fromSubmission({ ...minimal(8), enterprise: '' }, { chain: Chain.MAIN, height: NOW }))).to.equal(null);
  });

  it('opens a document carrying false on a read: the signed bytes are what they are', () => {
    expect(errorsAt(() => FluxAppSpecV8.deserialize({ ...minimal(8), enterprise: false, hash: 'h', height: NOW }, { chain: Chain.MAIN }))).to.equal(null);
  });

  it('is refused when it selects nodes, with the code that names the cure', () => {
    const errors = errorsAt(() => FluxAppSpecV8.fromSubmission(selecting(), { chain: Chain.MAIN, height: NOW }));
    assert.isNotNull(errors);
    const entry = errors.find((e) => e.code === CODES.ENCRYPTION_REQUIRED);
    expect(entry?.path).to.deep.equal(['nodes']);
    expect(entry?.meta?.['nodes']).to.equal(1);
    expect(entry).to.not.have.property('value');
  });

  it('is accepted, sentinel unstated and nodes selected, on a private registration', () => {
    expect(errorsAt(() => FluxAppSpecV8.fromPrivateSubmission({ ...unstated(), nodes: ['1.2.3.4'] }, { chain: Chain.MAIN, height: NOW }))).to.equal(null);
  });

  it('is accepted for a session, which broadcasts nothing', () => {
    expect(errorsAt(() => FluxAppSpecV8.fromSubmission({ ...unstated(), nodes: ['1.2.3.4'] }, { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION }))).to.equal(null);
  });

  it('is accepted on a read: the inside of a sealed app carries its nodes and no sentinel', () => {
    expect(errorsAt(() => FluxAppSpecV8.deserialize({ ...unstated(), nodes: ['1.2.3.4'], hash: 'h', height: NOW }, { chain: Chain.MAIN }))).to.equal(null);
  });
});

describe('an unstated height is the current era', () => {
  // Nothing here re-encrypts, so the sealed spec the opened one came from is a stand-in.
  const SEALED_STAND_IN = /** @type {import('@runonflux/flux-spec').SealedSpecBase} */ ({});
  const singleInstance = () => ({ ...minimal(8), instances: 1 });

  it('a submission with no height is judged by the rules in force now', () => {
    expect(errorsAt(() => FluxAppSpecV8.fromSubmission(singleInstance(), { chain: Chain.MAIN }))).to.equal(null);
    expect(errorsAt(() => FluxAppSpecV8.fromSubmission(singleInstance(), { chain: Chain.MAIN, height: 2_176_518 }))).to.not.equal(null);
  });

  it('a document with no height is read by the rules in force now', () => {
    expect(errorsAt(() => FluxAppSpecV8.deserialize(singleInstance(), { chain: Chain.MAIN }))).to.equal(null);
    expect(errorsAt(() => FluxAppSpecV8.deserialize({ ...singleInstance(), height: 2_176_518 }, { chain: Chain.MAIN }))).to.not.equal(null);
  });

  it('a decrypted spec is judged at the height its holder states, under either purpose', () => {
    const wrapped = new OpenedSpec({
      spec: FluxAppSpecV8.deserialize(singleInstance(), { chain: Chain.MAIN }),
      sealedSpec: SEALED_STAND_IN,
    });
    expect(errorsAt(() => wrapped.validateContents({ purpose: 'gossip' }))).to.equal(null);
    expect(errorsAt(() => wrapped.validateContents({ purpose: 'gossip', height: 2_176_518 }))).to.not.equal(null);
    expect(errorsAt(() => wrapped.validateContents({ purpose: 'submission' }))).to.equal(null);
    expect(errorsAt(() => wrapped.validateContents({ purpose: 'submission', height: 2_176_518 }))).to.not.equal(null);
  });

  it('a decrypted spec refuses a purpose other than gossip or submission', () => {
    const wrapped = new OpenedSpec({
      spec: FluxAppSpecV8.deserialize(singleInstance(), { chain: Chain.MAIN }),
      sealedSpec: SEALED_STAND_IN,
    });
    for (const purpose of ['Submission', 'registration', 42, null]) {
      let code;
      try {
        // @ts-expect-error a caller in plain JavaScript can name any purpose
        wrapped.validateContents({ purpose });
      } catch (error) {
        code = ValidationError.isValidationError(error) ? error.errors[0]?.code : undefined;
      }
      expect(code, JSON.stringify(purpose)).to.equal('UNKNOWN_VALIDATION_PURPOSE');
    }
  });
});

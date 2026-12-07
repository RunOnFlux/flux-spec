import { expect } from 'chai';
import { FluxAppSpecV9, ValidationPurpose, Chain } from '@runonflux/flux-spec';
import { checkFreeUpdate } from '../../../src/pricing/freeUpdatePolicy.js';
import { PricingEngine, meteredQuantities } from '../../../src/pricing/PricingEngine.js';

/** @import { OpenedSpec } from '@runonflux/flux-spec' */

/** The fixture's term, as every spec makeSpec builds states it. */
const TERM = 2592000;

// The confirming block's time. Fixed, and in the past: a rule that read the
// node's clock instead would see every event here as long expired.
const AS_OF = 1_700_000_000_000;
const HOUR = 3600000;

/**
 * Submission-shape component factory. Returns a plain component object
 * suitable for inclusion in a submission blob passed to fromSubmission().
 * @param {{name?: string, cpu?: number, memory?: number, swapGb?: number, rootFsGb?: number,
 *   persistentStorage?: unknown, ports?: unknown, loadBalancing?: unknown, shutdown?: unknown,
 *   preStop?: unknown, imageAuth?: unknown, replicaOverrides?: unknown}} [overrides]
 */
function makeComponent(overrides = {}) {
  return {
    name: overrides.name ?? 'web',
    image: 'nginx:latest',
    cpu: overrides.cpu ?? 1,
    memory: overrides.memory ?? 1000,
    swapGb: overrides.swapGb ?? 2,
    rootFsGb: overrides.rootFsGb ?? 2,
    persistentStorage: overrides.persistentStorage ?? {
      sizeGb: 10,
      mounts: { '/data': { source: 'data', destination: '/data' } },
    },
    ports: overrides.ports ?? {
      tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
    },
    ...(overrides.loadBalancing !== undefined ? { loadBalancing: overrides.loadBalancing } : {}),
    ...(overrides.shutdown !== undefined ? { shutdown: overrides.shutdown } : {}),
    ...(overrides.preStop !== undefined ? { preStop: overrides.preStop } : {}),
    ...(overrides.imageAuth !== undefined ? { imageAuth: overrides.imageAuth } : {}),
    ...(overrides.replicaOverrides !== undefined ? { replicaOverrides: overrides.replicaOverrides } : {}),
  };
}

/**
 * Build a real FluxAppSpecV9 instance via fromSubmission(). Overrides
 * are merged into the submission blob before validation+construction.
 * @param {Record<string, unknown>} [overrides]
 */
function makeSubmission(overrides = {}) {
  const {
    components: compOverrides,
    placement: placementOverrides,
    ...rest
  } = overrides;

  /** @type {Record<string, unknown>} */
  const submission = {
    version: 9,
    name: 'test-app',
    description: 'fixture',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['test@example.com'] },
    components: compOverrides ?? {
      web: makeComponent(),
    },
    ...rest,
  };

  if (placementOverrides) {
    submission['placement'] = placementOverrides;
  }

  return submission;
}

// imageAuth, telemetry and contentRef all force encryption. Pricing and the
// free-update rules are separate questions from confidentiality, so the specs
// they price are private ones, through the private door.
/** @param {Record<string, unknown>} [overrides] */
const makeSpec = (overrides) => FluxAppSpecV9.fromPrivateSubmission(makeSubmission(overrides), { chain: Chain.MAIN });
/**
 * A spec's wire form: what a caller that skipped construction would pass.
 * @param {Record<string, unknown>} [overrides]
 */
const wireOf = (overrides) => FluxAppSpecV9.fromSubmission(makeSubmission(overrides), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION }).serialize();

/**
 * @param {number} count
 * @param {number} hoursAgo
 */
function makeEvents(count, hoursAgo) {
  /** @type {import('../../../src/pricing/types.js').AppEvent[]} */
  const events = [];
  for (let i = 0; i < count; i += 1) {
    events.push({
      type: 'fluxappupdate',
      timestamp: AS_OF - (hoursAgo - i) * HOUR,
    });
  }
  return events;
}

// Mirror the production caller exactly: price each spec and read the quantities
// off the breakdown, with its real encryption flag. Building the map by hand
// here would be a second copy of what is metered, agreeing with whatever this
// file thought.
//
// Every rate is 1 so that no quantity's presence in the comparison depends on
// what it currently costs: a metered thing charged at zero must still block a
// free update, because rates are governance data and move without a release.
const ALL_RATES_ONE = {
  cpuRate: 1, memoryRate: 1, storageRate: 1, stdPortRate: 1, premPortRate: 1,
  staticIpRate: 1, minPrice: 0, minPriceFluxSats: 0,
};
const ALL_FEES_ONE = new Proxy({}, { get: () => 1, has: () => true });
const ENGINE = new PricingEngine({
  commodityRates: ALL_RATES_ONE, featureFees: ALL_FEES_ONE, fluxUsdPriceE4: 10000, modifiers: {},
});

/**
 * @param {OpenedSpec} spec
 * @param {boolean} [isEncrypted]
 */
async function meteredOf(spec, isEncrypted = false) {
  return meteredQuantities(await ENGINE.price(spec, {
    height: 0, duration: spec.termSeconds({ height: 0 }) || TERM, isEncrypted,
  }));
}

/**
 * @param {OpenedSpec} oldSpec
 * @param {OpenedSpec} newSpec
 * @param {import('../../../src/pricing/types.js').AppEvent[]} [events]
 * @param {number} [asOf]
 * @param {{oldEncrypted?: boolean, newEncrypted?: boolean}} [encryption]
 */
async function run(oldSpec, newSpec, events = [], asOf = AS_OF, encryption = {}) {
  const { oldEncrypted = false, newEncrypted = false } = encryption;
  return checkFreeUpdate({
    oldSpec,
    newSpec,
    oldTermSeconds: oldSpec.termSeconds({ height: 0 }),
    newTermSeconds: newSpec.termSeconds({ height: 0 }),
    oldMetered: await meteredOf(oldSpec, oldEncrypted),
    newMetered: await meteredOf(newSpec, newEncrypted),
    recentEvents: events,
    asOf,
  });
}

describe('checkFreeUpdate', () => {
  it('is never free across a version change, whatever the old spec carries', () => {
    // A v1-v8 spec has no ttl, no Placement and nothing metered; the version is
    // refused before any of them is read.
    // A partial double of a v8 spec: the version is refused before anything else is read.
    const legacy = /** @type {import('../../../src/pricing/types.js').PriceableSpec} */ ({ version: 8, placement: {} });
    // @ts-expect-error a caller in plain JavaScript can omit the metered quantities, which a version change never reads
    const result = checkFreeUpdate({ oldSpec: legacy, newSpec: makeSpec(), recentEvents: [], asOf: AS_OF });
    expect(result.free).to.equal(false);
    expect(result.refused).to.equal(undefined);
    expect(result.reason).to.match(/version changed/);
  });

  describe('input validation', () => {
    it('rejects non-object oldSpec', async () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-object spec
      expect(() => checkFreeUpdate({ oldSpec: null, newSpec: makeSpec(), recentEvents: [], asOf: AS_OF }))
        .to.throw(TypeError);
    });

    it('rejects non-object newSpec', async () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-object spec
      expect(() => checkFreeUpdate({ oldSpec: makeSpec(), newSpec: 'foo', recentEvents: [], asOf: AS_OF }))
        .to.throw(TypeError);
    });

    it('rejects metered inputs that are not Maps', async () => {
      expect(() => checkFreeUpdate({
        // @ts-expect-error a caller in plain JavaScript can pass metered quantities that are not a Map
        oldSpec: makeSpec(), newSpec: makeSpec(), oldMetered: [], newMetered: new Map(), recentEvents: [], asOf: AS_OF,
      })).to.throw(TypeError, /must be Maps/);
      expect(() => checkFreeUpdate({
        // A Set is refused plainly rather than iterated into nonsense.
        // @ts-expect-error a caller in plain JavaScript can pass metered quantities that are not a Map
        oldSpec: makeSpec(), newSpec: makeSpec(), oldMetered: new Map(), newMetered: new Set(['httpLb']), recentEvents: [], asOf: AS_OF,
      })).to.throw(TypeError, /must be Maps/);
    });

    it('rejects non-array recentEvents', async () => {
      expect(() => checkFreeUpdate({
        // @ts-expect-error a caller in plain JavaScript can pass non-array events
        oldSpec: makeSpec(), newSpec: makeSpec(), oldMetered: new Map(), newMetered: new Map(), recentEvents: null, asOf: AS_OF,
      })).to.throw(TypeError);
    });

    it('rejects a non-finite block time', async () => {
      expect(() => checkFreeUpdate({
        oldSpec: makeSpec(), newSpec: makeSpec(), oldTermSeconds: TERM, newTermSeconds: TERM,
        oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: NaN,
      })).to.throw(TypeError);
    });

    it('refuses an absent term rather than reading it as none', async () => {
      // @ts-expect-error a caller in plain JavaScript can leave the old term out
      expect(() => checkFreeUpdate({
        oldSpec: makeSpec(), newSpec: makeSpec(), newTermSeconds: TERM,
        oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
      })).to.throw(TypeError, /oldTermSeconds must be a non-negative whole number of seconds/);
      // @ts-expect-error a caller in plain JavaScript can leave the new term out
      expect(() => checkFreeUpdate({
        oldSpec: makeSpec(), newSpec: makeSpec(), oldTermSeconds: TERM,
        oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
      })).to.throw(TypeError, /newTermSeconds must be a non-negative whole number of seconds/);
    });

    it('refuses a term that is not a whole number of seconds', async () => {
      for (const bad of [-1, 1.5, NaN]) {
        expect(() => checkFreeUpdate({
          oldSpec: makeSpec(), newSpec: makeSpec(), oldTermSeconds: TERM, newTermSeconds: bad,
          oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
        }), String(bad)).to.throw(TypeError, /newTermSeconds/);
      }
    });

    // A serialized spec has no `placement` — it is a defaulted field that only
    // materialises on the instance — so the rules cannot run on one.
    describe('a serialized spec is refused at the door', () => {
      /**
       * @param {unknown} oldSpec
       * @param {unknown} newSpec
       */
      const call = (oldSpec, newSpec) => () => checkFreeUpdate({
        // @ts-expect-error a caller in plain JavaScript can pass a serialized spec
        oldSpec, newSpec, oldTermSeconds: TERM, newTermSeconds: TERM,
        oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
      });

      it('refuses two serialized specs, naming what is wrong', async () => {
        const wire = wireOf();
        expect(call(wire, wire)).to.throw(TypeError, /placement must be a Placement/);
      });

      it('refuses a mixed pair rather than billing it', async () => {
        // The dangerous one: Placement.equals answers false for anything that is
        // not a Placement, so without this door the update would read as a
        // placement change and be billed.
        const spec = makeSpec();
        const wire = wireOf();
        expect(call(spec, wire)).to.throw(TypeError, /placement must be a Placement/);
        expect(call(wire, spec)).to.throw(TypeError, /placement must be a Placement/);
      });

      it('still answers for the constructed specs every caller passes', async () => {
        const spec = makeSpec();
        expect(checkFreeUpdate({
          oldSpec: spec, newSpec: spec, oldTermSeconds: TERM, newTermSeconds: TERM,
          oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
        }).free).to.equal(true);
      });
    });
  });

  describe('identical spec', () => {
    it('allows identical specs', async () => {
      const spec = makeSpec();
      const result = await run(spec, spec);
      expect(result.free).to.equal(true);
      expect(result.reason).to.equal('free update');
    });

    // A free update buys no time, and it must not hand back a shortened ttl to
    // apply either — that would rewrite content the owner signed. The caller
    // holds the app's term start unchanged instead.
    it('offers no adjusted expiry to apply to the spec', async () => {
      const spec = makeSpec();
      expect(await run(spec, spec)).to.not.have.property('newExpire');
    });
  });

  describe('structural changes', () => {
    it('rejects a longer term, read from the terms the caller states', async () => {
      const spec = makeSpec();
      const result = checkFreeUpdate({
        oldSpec: spec, newSpec: spec, oldTermSeconds: TERM, newTermSeconds: TERM + 1,
        oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
      });
      expect(result.free).to.equal(false);
      expect(result.reason).to.equal('TTL increased');
    });

    it('allows a shorter term', async () => {
      const spec = makeSpec();
      expect(checkFreeUpdate({
        oldSpec: spec, newSpec: spec, oldTermSeconds: TERM, newTermSeconds: TERM - 1,
        oldMetered: new Map(), newMetered: new Map(), recentEvents: [], asOf: AS_OF,
      }).free).to.equal(true);
    });

    it('rejects instances change', async () => {
      const result = await run(makeSpec(), makeSpec({ instances: 5 }));
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('instances');
    });

    it('rejects placement.staticIp change', async () => {
      const newSpec = makeSpec({ placement: { staticIp: true } });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('placement');
    });

    it('rejects placement.dataCenter change', async () => {
      const newSpec = makeSpec({ placement: { dataCenter: true } });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('placement');
    });

    it('rejects placement.geoAllow change from null to non-empty', async () => {
      // Geo list comparison walks the array entries by index and
      // compares continent/country/region triples.
      const newSpec = makeSpec({ placement: { geoAllow: [{ continent: 'EU' }] } });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('placement');
    });

    it('allows renaming a component that keeps every metered quantity', async () => {
      // The network charges for the app's totals and features, not for what its
      // components are called: a rename asks for nothing more.
      const oldSpec = makeSpec();
      const newSpec = makeSpec({ components: { api: makeComponent({ name: 'api' }) } });
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(true);
    });

    it('prices adding a component, by the quantities it adds', async () => {
      const oldSpec = makeSpec();
      const newSpec = makeSpec({
        components: {
          web: makeComponent(),
          api: makeComponent({
            name: 'api',
            ports: { tcp_80: { containerPort: 80, hostPort: 31001, protocol: 'tcp' } },
          }),
        },
      });
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.equal('cpu increased');
    });
  });

  describe('resource checks', () => {
    it('rejects cpu increase', async () => {
      const newSpec = makeSpec({
        components: { web: makeComponent({ cpu: 2 }) },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('cpu');
    });

    it('rejects memory increase', async () => {
      const newSpec = makeSpec({
        components: { web: makeComponent({ memory: 2000 }) },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('memory');
    });

    it('rejects storage increase via sizeGb', async () => {
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 20,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('storage');
    });

    it('allows dropping a component to stateless (sizeGb 0) as a free update', async () => {
      // Going stateless REDUCES what the owner uses, so it stays free — the
      // rule disqualifies increases only. A component may declare no
      // persistent volume at all, and an owner dropping an unused volume is
      // not charged for shrinking their own app.
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            rootFsGb: 2,
            persistentStorage: { sizeGb: 0, mounts: {} },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(true);
    });

    it('rejects storage increase via imageReserve', async () => {
      // rootFsGb counts toward the storage total, separately from sizeGb.
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            rootFsGb: 5,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('storage');
    });

    it('rejects storage increase via swap', async () => {
      const newSpec = makeSpec({
        components: {
          web: makeComponent({ swapGb: 10 }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('storage');
    });

    it('allows resource decreases', async () => {
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            cpu: 0.5,
            memory: 500,
            rootFsGb: 1,
            persistentStorage: {
              sizeGb: 5,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
            swapGb: 1,
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(true);
    });

    it('rejects premium port increase', async () => {
      // Old has port 31000 (standard); new adds port 443 (premium,
      // < 1024). Premium port count went from 0 to 1.
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
              tcp_443: { containerPort: 443, hostPort: 443, protocol: 'tcp' },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('premium');
    });

    // A named replica binds the port its override gives it, and that is the
    // port the pricer counts: moving replicas onto premium ports adds premium
    // ports, whatever the component declares.
    it('refuses a replica moved onto a premium port by its override', async () => {
      /** @param {Record<string, unknown>} replicaOverrides */
      function pinned(replicaOverrides) {
        return makeSpec({
          assignment: { targetIps: { '203.0.113.7': ['s1', 's2', 's3'] } },
          components: {
            web: makeComponent({
              ports: { game: { containerPort: 35000, hostPort: 35000, protocol: 'tcp' } },
              replicaOverrides,
            }),
          },
        });
      }
      const oldSpec = pinned({ s2: { ports: { game: { hostPort: 35001 } } }, s3: { ports: { game: { hostPort: 35002 } } } });
      const newSpec = pinned({ s2: { ports: { game: { hostPort: 443 } } }, s3: { ports: { game: { hostPort: 80 } } } });
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.equal('premiumPorts increased');
    });

    it('allows swapping a standard port for another standard port', async () => {
      // Neither old nor new has a premium port — just renumbering
      // a non-premium port. This should be allowed as a free update.
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              tcp_80: { containerPort: 80, hostPort: 32000, protocol: 'tcp' },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(true);
    });
  });

  describe('feature-delta rule', () => {
    // new.featureSet must be a subset of old.featureSet — no
    // features added, even currently-zero-fee ones. Prevents an
    // owner from sneaking a currently-free feature into their
    // spec during a free-update window and benefiting when the
    // fee becomes non-zero later.

    it('rejects adding gracefulShutdown on a free update', async () => {
      const oldSpec = makeSpec();
      const newSpec = makeSpec({
        components: {
          web: makeComponent({ shutdown: { gracefulTimeout: 300 } }),
        },
      });
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('gracefulShutdown');
    });

    it('rejects adding HTTP load balancing on a free update', async () => {
      // Load balancing on the port the old spec already has, so the feature is
      // the only change and the feature check alone can refuse it.
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            loadBalancing: {
              tcp_80: { provider: 'haproxy', mode: 'http' },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('httpLb');
    });

    it('rejects adding a custom domain count (LB already present)', async () => {
      // Old has HTTP LB but no custom domains. New adds a custom
      // domain. customDomains is a separate feature from httpLb
      // and must trip the delta check independently.
      const lbPorts = {
        tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
        http: { containerPort: 8080, hostPort: 31001, protocol: 'tcp' },
      };
      const oldSpec = makeSpec({
        components: {
          web: makeComponent({
            ports: lbPorts,
            loadBalancing: {
              http: { provider: 'haproxy', mode: 'http' },
            },
          }),
        },
      });
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            ports: lbPorts,
            loadBalancing: {
              http: { provider: 'haproxy', mode: 'http', customDomains: ['foo.com'] },
            },
          }),
        },
      });
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('customDomains');
    });

    it('allows removing a feature on a free update', async () => {
      // The rule is a one-way subset: features in new must be a
      // subset of features in old, meaning removal is fine.
      const oldSpec = makeSpec({
        components: {
          web: makeComponent({ shutdown: { gracefulTimeout: 300 } }),
        },
      });
      const newSpec = makeSpec();
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(true);
    });

    it('allows keeping the same feature set unchanged', async () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
              http: { containerPort: 8080, hostPort: 31001, protocol: 'tcp' },
            },
            shutdown: { gracefulTimeout: 300 },
            loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
          }),
        },
      });
      const result = await run(spec, spec);
      expect(result.free).to.equal(true);
    });

    it('rejects a zero-fee feature addition (preStop with no rate yet)', async () => {
      // preStop currently has a zero fee in v9 launch rates, but
      // it's still a "feature" per extractPricingInputs. Adding
      // it during a free-update window must be blocked so the
      // owner doesn't benefit if preStopFee becomes non-zero later.
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            preStop: { type: 'exec', cmd: ['/bye'], timeout: 30 },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('preStop');
    });

    it('rejects flipping an app to encrypted on a free update (the became-encrypted loophole)', async () => {
      // Encryption is not a spec-body field — it is the isEncrypted flag the
      // caller supplies. A cleartext->encrypted update adds the encryptedSpec
      // feature, which the rule must catch even though the spec body is
      // otherwise identical. encryptedSpecFee is $0 at launch; this guards the
      // moment it goes non-zero.
      const spec = makeSpec();
      const result = await run(spec, spec, [], AS_OF, { oldEncrypted: false, newEncrypted: true });
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('encryptedSpec');
    });

    it('allows an already-encrypted app to stay encrypted on a free update', async () => {
      // Same encryption state both sides: encryptedSpec is in both feature
      // sets, so it is not newly added and the update stays free.
      const spec = makeSpec();
      const result = await run(spec, spec, [], AS_OF, { oldEncrypted: true, newEncrypted: true });
      expect(result.free).to.equal(true);
    });

    it('rejects adding telemetry on a free update', async () => {
      const newSpec = makeSpec({
        telemetry: { provider: 'datadog', site: 'datadoghq.com', apiKey: 'x' },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('telemetry');
    });

    it('rejects adding mesh on a free update', async () => {
      const newSpec = makeSpec({ network: { mesh: true } });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('mesh');
    });

    it('rejects adding contentBlobs on a free update', async () => {
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: {
                '/data': {
                  source: 'data', destination: '/data', type: 'file',
                  contentRef: { hash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
                },
              },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('contentBlobs');
    });

    it('rejects adding dnsLb on a free update', async () => {
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            loadBalancing: {
              tcp_80: {
                provider: 'powerdns',
                strategy: 'roundRobin',
                ttl: 60,
              },
            },
          }),
        },
      });
      const result = await run(makeSpec(), newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('dnsLb');
    });
  });

  // ── Every metered quantity, generically ──────────────────────────────
  //
  // The named tests above cover chosen quantities. This drives the rule from the
  // map itself: whatever the pricer
  // meters, an increase in it must refuse. Together with the coverage test in
  // PricingEngine.test.js — the map covers the breakdown — a priced quantity
  // cannot reach production without a guard.
  describe('an increase in any metered quantity refuses', () => {
    it('refuses every quantity in turn, and the set is not empty', async () => {
      const baseline = await meteredOf(makeSpec());
      expect(baseline.size, 'nothing is metered — this test proves nothing').to.be.greaterThan(6);

      const spec = makeSpec();
      const refused = [];
      for (const [quantity, count] of baseline) {
        const raised = new Map(baseline);
        raised.set(quantity, count + 1);
        // eslint-disable-next-line no-await-in-loop
        const result = checkFreeUpdate({
          oldSpec: spec,
          newSpec: spec,
          oldTermSeconds: TERM,
          newTermSeconds: TERM,
          oldMetered: baseline,
          newMetered: raised,
          recentEvents: [],
          asOf: AS_OF,
        });
        expect(result.free, `${quantity} increased and the update was still free`).to.equal(false);
        expect(result.reason).to.include(quantity);
        refused.push(quantity);
      }
      expect(refused).to.have.lengthOf(baseline.size);
    });

    it('allows a decrease in any of them', async () => {
      const baseline = await meteredOf(makeSpec());
      const spec = makeSpec();
      for (const [quantity, count] of baseline) {
        const lowered = new Map(baseline);
        lowered.set(quantity, Math.max(0, count - 1));
        const result = checkFreeUpdate({
          oldSpec: spec,
          newSpec: spec,
          oldTermSeconds: TERM,
          newTermSeconds: TERM,
          oldMetered: baseline,
          newMetered: lowered,
          recentEvents: [],
          asOf: AS_OF,
        });
        expect(result.free, `${quantity} decreased and the update was refused`).to.equal(true);
      }
    });

    it('treats a quantity absent from the old map as zero, not as unknown', async () => {
      // A quantity the old breakdown never carried — a feature added to the
      // registry between the two prices — must read as 0 rather than skipping
      // the comparison.
      const spec = makeSpec();
      const result = checkFreeUpdate({
        oldSpec: spec,
        newSpec: spec,
        oldTermSeconds: TERM,
        newTermSeconds: TERM,
        oldMetered: new Map(),
        newMetered: new Map([['feature:somethingNew', 1]]),
        recentEvents: [],
        asOf: AS_OF,
      });
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('somethingNew');
    });

    it('refuses a standard-port increase, whatever standard ports cost today', async () => {
      // Standard ports are metered whatever their rate, so this holds on the
      // quantity, not its price.
      const oldSpec = makeSpec();
      const newSpec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
              tcp_81: { containerPort: 81, hostPort: 31001, protocol: 'tcp' },
            },
          }),
        },
      });
      const result = await run(oldSpec, newSpec);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('standardPorts');
    });

    it('refuses more units of a feature already switched on', async () => {
      // The feature name is on both sides; the count is what increases. One
      // custom domain becoming three is three times the fee.
      /** @param {string[]} domains */
      const withDomains = (domains) => makeSpec({
        components: {
          web: makeComponent({
            loadBalancing: { tcp_80: { provider: 'haproxy', mode: 'http', customDomains: domains } },
          }),
        },
      });
      const result = await run(withDomains(['a.example.com']), withDomains(['a.example.com', 'b.example.com', 'c.example.com']));
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('customDomains');
    });
  });

  describe('rate limiting', () => {
    it('allows the fifth update in 24h', async () => {
      const events = makeEvents(4, 20);
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(true);
    });

    it('refuses the sixth update in 24h', async () => {
      const events = makeEvents(5, 20);
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('24h');
    });

    it('allows the eighth update in 48h', async () => {
      const events = makeEvents(7, 40);
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(true);
    });

    it('refuses the ninth update in 48h', async () => {
      const events = makeEvents(8, 40);
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('48h');
    });

    it('allows the tenth update in 120h', async () => {
      const events = makeEvents(9, 100);
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(true);
    });

    it('refuses the eleventh update in 120h', async () => {
      const events = makeEvents(10, 100);
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(false);
      expect(result.reason).to.include('120h');
    });

    // A rate rejection is a DISTINGUISHED outcome: every spec rule passed —
    // the update is free-shaped, it buys nothing — but the allowance is
    // spent. The consumer must refuse it rather than price it: money alone
    // cannot convert an update that asks for nothing into a term purchase.
    it('marks a rate-limited free-shaped update as refused', async () => {
      const result = await run(makeSpec(), makeSpec(), makeEvents(5, 20));
      expect(result.free).to.equal(false);
      expect(result.refused).to.equal(true);
    });

    it('never marks a shape rejection as refused - that update is simply priced', async () => {
      const grown = makeSpec({ ttl: TERM + 3600 });
      const result = await run(makeSpec(), grown, makeEvents(5, 20));
      expect(result.free).to.equal(false);
      expect(result.refused).to.equal(undefined);
    });

    it('ignores registration events in the rate count', async () => {
      // Only fluxappupdate / zelappupdate events consume the
      // update budget. A flood of registration events should
      // not block a free update.
      const events = Array.from({ length: 6 }, (_, i) => ({
        type: 'fluxappregister',
        timestamp: AS_OF - (20 - i) * HOUR,
      }));
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(true);
    });

    it('ignores events outside the 120h window', async () => {
      const events = makeEvents(15, 200); // all > 120h ago
      const result = await run(makeSpec(), makeSpec(), events);
      expect(result.free).to.equal(true);
    });

    // The windows end at the confirming block. A node that reads the chain
    // later, with messages confirmed after this one already stored, must
    // count exactly what a node reading it live counted.
    it('does not count an update confirmed after the block', async () => {
      const later = Array.from({ length: 5 }, (_, i) => ({
        type: 'fluxappupdate',
        timestamp: AS_OF + (i + 1) * HOUR,
      }));
      const result = await run(makeSpec(), makeSpec(), later);
      expect(result.free).to.equal(true);
    });

    it('anchors the windows on the block time it is given', async () => {
      const events = makeEvents(5, 20);
      const atTheBlock = await run(makeSpec(), makeSpec(), events, AS_OF);
      const aDayLater = await run(makeSpec(), makeSpec(), events, AS_OF + 25 * HOUR);
      expect(atTheBlock.refused).to.equal(true);
      expect(aDayLater.free).to.equal(true);
    });
  });
});

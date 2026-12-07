import { assert, expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { FeatureEntitlements, requiredGrantsFor } from '../../../src/entitlements/FeatureEntitlements.js';
import { PolicyGroupHistory } from '../../../src/chain/PolicyGroupHistory.js';
import {
  GROUP_ACTION, DEFAULT_GROUP_ID, ADDR_TYPE, ADDR_TYPE_NAME,
} from '../../../src/chain/PolicyGroupMessage.js';
import { FEATURE_BIT, FEATURE_PARENT, ancestorsOf } from '../../../src/chain/featureBits.js';
import { SOFT_FORK_EFFECTIVE_DEPTH } from '../../../src/constants.js';

const DEPTH = SOFT_FORK_EFFECTIVE_DEPTH;

const FLUXID_A = new Uint8Array(21).fill(0xaa);
const FLUXID_B = new Uint8Array(21).fill(0xbb);

/**
 * An upsert definition message, as parse gives it.
 * @param {number} groupId
 * @param {number} bitmap
 * @returns {import('../../../src/chain/types.js').ParsedDefinition}
 */
function defMsg(groupId, bitmap) {
  return {
    subtype: 'definition', groupId, bitmap, actionByte: GROUP_ACTION.upsert, action: 'upsert', bytesConsumed: 8,
  };
}

/**
 * An upsert membership message naming one bitcoin fluxid, as parse gives it.
 * @param {number} groupId
 * @param {Uint8Array} fluxidBytes
 * @returns {import('../../../src/chain/types.js').ParsedMembership}
 */
function memMsg(groupId, fluxidBytes) {
  return {
    subtype: 'membership',
    groupId,
    actionByte: GROUP_ACTION.upsert,
    action: 'upsert',
    fluxids: [{
      addrType: ADDR_TYPE.bitcoin, addrTypeName: ADDR_TYPE_NAME[ADDR_TYPE.bitcoin] ?? null, bytes: fluxidBytes,
    }],
    bytesConsumed: 5 + fluxidBytes.length,
  };
}

/**
 * The bit a gated feature is granted at.
 * @param {string} feature
 */
function bitOf(feature) {
  const bit = FEATURE_BIT[feature];
  if (bit === undefined) throw new Error(`${feature} has no feature bit`);
  return bit;
}

/**
 * Submission-shape component factory. Returns a plain component object
 * suitable for inclusion in a submission blob passed to fromSubmission().
 * @param {{name?: string, cpu?: number, memory?: number, swapGb?: number, rootFsGb?: number,
 *   persistentStorage?: unknown, ports?: unknown, shutdown?: unknown, preStop?: unknown,
 *   imageAuth?: unknown}} [overrides]
 */
function makeComponent(overrides = {}) {
  return {
    name: overrides.name ?? 'web',
    image: 'nginx:latest',
    cpu: overrides.cpu ?? 0.5,
    memory: overrides.memory ?? 500,
    swapGb: overrides.swapGb ?? 0,
    rootFsGb: overrides.rootFsGb ?? 1,
    persistentStorage: overrides.persistentStorage ?? {
      sizeGb: 5,
      mounts: { '/data': { source: 'data', destination: '/data' } },
    },
    ports: overrides.ports ?? {
      http: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
    },
    ...(overrides.shutdown !== undefined ? { shutdown: overrides.shutdown } : {}),
    ...(overrides.preStop !== undefined ? { preStop: overrides.preStop } : {}),
    ...(overrides.imageAuth !== undefined ? { imageAuth: overrides.imageAuth } : {}),
  };
}

/**
 * Build a real FluxAppSpecV9 instance via fromSubmission(). Overrides
 * are merged into the submission blob before validation+construction.
 * @param {Record<string, unknown>} [overrides]
 */
function makeSpec(overrides = {}) {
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
    instances: 1,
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

  // Several gated features force encryption (telemetry carries an API key), and
  // entitlement is a separate question from confidentiality — these specs are
  // the private kind, so they come through the private door.
  return FluxAppSpecV9.fromPrivateSubmission(submission, { chain: Chain.MAIN });
}

// Minimal spec that uses no gated features.
function bareSpec() {
  return makeSpec();
}

// Spec with telemetry (a gated feature).
function telemetrySpec() {
  return makeSpec({
    telemetry: { provider: 'datadog', site: 'datadoghq.com', apiKey: 'test-key' },
  });
}

// Spec with gracefulShutdown (gated feature).
function shutdownSpec() {
  return makeSpec({
    components: {
      web: makeComponent({ shutdown: { gracefulTimeout: 30 } }),
    },
  });
}

// Spec with an HTTP load balancer on the web port, plus any extra HAProxy
// options (managedCertificates / customDomains / …) merged in.
/** @param {Record<string, unknown>} [lbOverrides] */
function httpLbSpec(lbOverrides = {}) {
  return makeSpec({
    components: {
      web: {
        ...makeComponent(),
        loadBalancing: { http: { provider: 'haproxy', mode: 'http', ...lbOverrides } },
      },
    },
  });
}

/**
 * A spec that uses one named child feature, for the redundancy check below.
 *
 * Listed per child rather than derived, because "a spec that uses X" is exactly
 * the knowledge a detector encodes and deriving it from the detector would make
 * the assertion circular. A child with no entry here fails the test rather than
 * skipping it — see the `expect` on `spec`.
 */
/** @param {string} child */
function specUsing(child) {
  switch (child) {
    case 'managedCerts':
      return httpLbSpec({ managedCertificates: true, customDomains: ['x.example.com'] });
    case 'backendTls':
      return httpLbSpec({ backendTls: { verify: 'none' } });
    case 'networkSharing':
      return makeSpec({ dependencies: { otherapp: { strength: 'wants', network: true } } });
    default:
      return null;
  }
}

// Spec with a TCP load balancer carrying customDomains (SNI routing).
function tcpCustomDomainsSpec() {
  return makeSpec({
    components: {
      web: {
        ...makeComponent({ ports: { tcp: { containerPort: 8080, hostPort: 31001, protocol: 'tcp' } } }),
        loadBalancing: { tcp: { provider: 'haproxy', mode: 'tcp', customDomains: ['app.example.com'] } },
      },
    },
  });
}

describe('FeatureEntitlements (policy-group based)', () => {
  it('rejects construction without groupHistory', () => {
    // @ts-expect-error a caller in plain JavaScript can omit the group history
    expect(() => new FeatureEntitlements({})).to.throw(TypeError);
  });

  describe('resolve', () => {
    it('returns empty grants when no groups are defined', () => {
      const h = new PolicyGroupHistory();
      const fe = new FeatureEntitlements({ groupHistory: h });
      const result = fe.resolve(FLUXID_A, 100);
      expect(result.grantedFeatures.size).to.equal(0);
    });

    it('includes default group grants for all fluxids', () => {
      const h = new PolicyGroupHistory();
      // Default group grants gracefulShutdown
      h.add(defMsg(DEFAULT_GROUP_ID, 1 << bitOf('gracefulShutdown')), 1, 0);
      const fe = new FeatureEntitlements({ groupHistory: h });

      const result = fe.resolve(FLUXID_A, 1 + DEPTH);
      expect(result.grantedFeatures.has('gracefulShutdown')).to.be.true;
    });

    it('unions grants from multiple groups', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(0, 1 << bitOf('gracefulShutdown')), 1, 0);
      h.add(defMsg(1, 1 << bitOf('telemetry')), 1, 0);
      h.add(memMsg(1, FLUXID_A), 1, 0);
      const fe = new FeatureEntitlements({ groupHistory: h });

      const result = fe.resolve(FLUXID_A, 1 + DEPTH);
      expect(result.grantedFeatures.has('gracefulShutdown')).to.be.true;
      expect(result.grantedFeatures.has('telemetry')).to.be.true;
    });

    it('does not grant non-member groups', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 1 << bitOf('telemetry')), 1, 0);
      // FLUXID_A is NOT a member of group 1
      const fe = new FeatureEntitlements({ groupHistory: h });

      const result = fe.resolve(FLUXID_A, 1 + DEPTH);
      expect(result.grantedFeatures.has('telemetry')).to.be.false;
    });
  });

  describe('check', () => {
    it('refuses a call that does not state whether the spec is encrypted', () => {
      const fe = new FeatureEntitlements({ groupHistory: new PolicyGroupHistory() });
      // @ts-expect-error a caller in plain JavaScript can omit isEncrypted
      expect(() => fe.check(FLUXID_A, bareSpec(), 100)).to.throw(TypeError, /isEncrypted/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-boolean isEncrypted
      expect(() => fe.check(FLUXID_A, bareSpec(), 100, 'true')).to.throw(TypeError, /isEncrypted/);
    });

    it('allows a spec that uses no gated features', () => {
      const h = new PolicyGroupHistory();
      const fe = new FeatureEntitlements({ groupHistory: h });
      const result = fe.check(FLUXID_A, bareSpec(), 100, false);
      expect(result.allowed).to.be.true;
    });

    it('accepts the isEncrypted flag and treats encryptedSpec as ungated', () => {
      // encryptedSpec is detected from the isEncrypted flag but carries no
      // feature bit, so an encrypted spec with no gated features is still
      // allowed. Locks the flag flowing through check() without altering the
      // verdict (and future-proofs a gated encryption-derived feature).
      const h = new PolicyGroupHistory();
      const fe = new FeatureEntitlements({ groupHistory: h });
      const result = fe.check(FLUXID_A, bareSpec(), 100, true);
      expect(result.allowed).to.be.true;
    });

    it('denies a spec using telemetry without a grant', () => {
      const h = new PolicyGroupHistory();
      const fe = new FeatureEntitlements({ groupHistory: h });
      const result = fe.check(FLUXID_A, telemetrySpec(), 100, false);
      assert.isFalse(result.allowed);
      expect(result.missing).to.include('telemetry');
    });

    it('allows telemetry when granted via group membership', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 1 << bitOf('telemetry')), 1, 0);
      h.add(memMsg(1, FLUXID_A), 1, 0);
      const fe = new FeatureEntitlements({ groupHistory: h });

      const result = fe.check(FLUXID_A, telemetrySpec(), 1 + DEPTH, false);
      expect(result.allowed).to.be.true;
    });

    it('allows telemetry when granted via default group', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(DEFAULT_GROUP_ID, 1 << bitOf('telemetry')), 1, 0);
      const fe = new FeatureEntitlements({ groupHistory: h });

      const result = fe.check(FLUXID_A, telemetrySpec(), 1 + DEPTH, false);
      expect(result.allowed).to.be.true;
    });

    it('denies when fluxid lacks one of multiple required features', () => {
      const h = new PolicyGroupHistory();
      // Grant only gracefulShutdown, not telemetry
      h.add(defMsg(0, 1 << bitOf('gracefulShutdown')), 1, 0);
      const fe = new FeatureEntitlements({ groupHistory: h });

      // Spec that uses both telemetry and gracefulShutdown
      const spec = makeSpec({
        telemetry: { provider: 'datadog', site: 'datadoghq.com', apiKey: 'test-key' },
        components: {
          web: makeComponent({ shutdown: { gracefulTimeout: 30 } }),
        },
      });

      const result = fe.check(FLUXID_A, spec, 1 + DEPTH, false);
      assert.isFalse(result.allowed);
      expect(result.missing).to.include('telemetry');
      expect(result.missing).to.not.include('gracefulShutdown');
    });

    it('reports all missing features, not just the first', () => {
      const h = new PolicyGroupHistory();
      const fe = new FeatureEntitlements({ groupHistory: h });

      const spec = makeSpec({
        telemetry: { provider: 'datadog', site: 'datadoghq.com', apiKey: 'test-key' },
        components: {
          web: makeComponent({
            shutdown: { gracefulTimeout: 30 },
            preStop: { type: 'exec', cmd: ['/bin/stop'], timeout: 30 },
          }),
        },
      });

      const result = fe.check(FLUXID_A, spec, 100, false);
      assert.isFalse(result.allowed);
      expect(result.missing).to.include('telemetry');
      expect(result.missing).to.include('gracefulShutdown');
      expect(result.missing).to.include('preStop');
    });

    it('isolates fluxids -- grants to A do not apply to B', () => {
      const h = new PolicyGroupHistory();
      h.add(defMsg(1, 1 << bitOf('telemetry')), 1, 0);
      h.add(memMsg(1, FLUXID_A), 1, 0);
      const fe = new FeatureEntitlements({ groupHistory: h });

      expect(fe.check(FLUXID_A, telemetrySpec(), 1 + DEPTH, false).allowed).to.be.true;
      expect(fe.check(FLUXID_B, telemetrySpec(), 1 + DEPTH, false).allowed).to.be.false;
    });
  });
});

describe('a name every object carries', () => {
  it('is no feature: it has no ancestors and needs no grant', () => {
    for (const name of ['toString', 'constructor', '__proto__']) {
      expect(ancestorsOf(name), name).to.deep.equal([]);
      const { required, anyOfGroups } = requiredGrantsFor(new Set([name]));
      expect([...required], name).to.deep.equal([]);
      expect(anyOfGroups, name).to.deep.equal([]);
    }
  });
});

describe('recursive feature tree gating', () => {
  const H = 1 + DEPTH;

  // Grant a set of features to everyone via the default group.
  /** @param {...string} features */
  function grantAll(...features) {
    const h = new PolicyGroupHistory();
    let bitmap = 0;
    for (const f of features) bitmap |= (1 << bitOf(f));
    h.add(defMsg(DEFAULT_GROUP_ID, bitmap >>> 0), 1, 0);
    return new FeatureEntitlements({ groupHistory: h });
  }

  it('allows a child feature when both it and its parent are granted', () => {
    const fe = grantAll('httpLb', 'managedCerts');
    expect(fe.check(FLUXID_A, httpLbSpec({ managedCertificates: true }), H, false).allowed).to.be.true;
  });

  // The ancestor rule, asked directly.
  //
  // Through `check` it cannot be asked at all: every child in FEATURE_PARENT is
  // structurally inseparable from its parent — managedCerts and backendTls need a
  // load-balancing entry, which IS httpLb; networkSharing needs a dependency edge,
  // which IS appRelationships — so every spec carries the parent anyway and the
  // walk's own behaviour is invisible. The test below this one passes with the
  // walk deleted, for that reason, and so did the whole package at 672.
  //
  // That redundancy is a property of the spec schema, not of the feature tree.
  // `requiredGrantsFor` takes the SET, so the rule answers for itself.
  describe('requiredGrantsFor — the tree, independent of what a spec happens to carry', () => {
    it('requires the parent of every child feature', () => {
      const pairs = Object.entries(FEATURE_PARENT).filter(([, parent]) => parent);
      expect(pairs.length, 'no child features left — this test and the walk are both dead')
        .to.be.greaterThan(0);

      for (const [child, parent] of pairs) {
        const { required } = requiredGrantsFor(new Set([child]));
        expect(required.has(child), `${child} requires itself`).to.equal(true);
        expect(required.has(parent), `${child} must require ${parent}`).to.equal(true);
      }
    });

    it('walks the whole chain, not just one step', () => {
      // Guards a grandchild the day one is added: ancestorsOf climbs to the root,
      // and a one-step version would pass the test above and fail here.
      for (const [child] of Object.entries(FEATURE_PARENT).filter(([, p]) => p)) {
        const { required } = requiredGrantsFor(new Set([child]));
        for (const ancestor of ancestorsOf(child)) {
          expect(required.has(ancestor), `${child} must require ${ancestor}`).to.equal(true);
        }
      }
    });

    it('requires nothing for a feature that is not gated', () => {
      expect(requiredGrantsFor(new Set(['sync'])).required.size).to.equal(0);
    });
  });

  it('denies a child when its parent (httpLb) is not granted', () => {
    const fe = grantAll('managedCerts'); // child granted, parent withheld
    const result = fe.check(FLUXID_A, httpLbSpec({ managedCertificates: true }), H, false);
    assert.isFalse(result.allowed);
    expect(result.missing).to.include('httpLb');
  });

  it('denies the child itself when only the parent is granted', () => {
    const fe = grantAll('httpLb'); // parent only
    const result = fe.check(FLUXID_A, httpLbSpec({ managedCertificates: true }), H, false);
    assert.isFalse(result.allowed);
    expect(result.missing).to.include('managedCerts');
  });

  it('parent-off disables the whole subtree regardless of child grants', () => {
    const fe = grantAll('managedCerts', 'backendTls', 'customDomains'); // httpLb withheld
    const result = fe.check(FLUXID_A, httpLbSpec({
      managedCertificates: true,
      backendTls: { verify: 'required' },
      customDomains: ['a.example.com'],
    }), H, false);
    assert.isFalse(result.allowed);
    expect(result.missing).to.include('httpLb');
  });

  it('allows a multi-mode option under whichever host mode it is used in', () => {
    expect(grantAll('httpLb', 'customDomains')
      .check(FLUXID_A, httpLbSpec({ customDomains: ['a.example.com'] }), H, false).allowed).to.be.true;
    expect(grantAll('tcpLb', 'customDomains')
      .check(FLUXID_A, tcpCustomDomainsSpec(), H, false).allowed).to.be.true;
  });

  it('requires the actual host mode used, not merely any host mode granted', () => {
    // customDomains on a TCP LB while only httpLb is granted: the used mode
    // (tcpLb) is co-detected and required, so this is denied.
    const fe = grantAll('httpLb', 'customDomains');
    const result = fe.check(FLUXID_A, tcpCustomDomainsSpec(), H, false);
    assert.isFalse(result.allowed);
    expect(result.missing).to.include('tcpLb');
  });
});

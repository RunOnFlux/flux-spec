import { expect } from 'chai';
import { FluxAppSpecV9, ENCRYPTION_FORCING_FEATURES, Chain } from '@runonflux/flux-spec';
import { entriesOf } from '@runonflux/flux-spec/internal';
import {
  FEATURE_BIT,
  FEATURE_PARENT,
  FEATURE_REQUIRES_ANY,
  UNGATED_FEATURES,
  ancestorsOf,
} from '../../src/chain/featureBits.js';
import { readFileSync } from 'node:fs';
import { TAG_BY_NAME } from '../../src/chain/PriceMessage.js';
import {
  FEATURE_DETECTORS,
  extractPricingInputs,
} from '../../src/pricing/extractPricingInputs.js';
import { PricingEngine } from '../../src/pricing/PricingEngine.js';
import {
  FEATURE_REGISTRY,
  FORCING_NAME_TO_FEATURE,
  NON_FEATURE_FORCING,
  ARCANE_NAME_TO_FEATURE,
  ARCANE_REQUIRING_FEATURES,
} from '../../src/features/registry.js';
import { FEATURE_FEE_TAGS } from '../../src/chain/featureFeeTags.js';

/**
 * The feature registry is the single definition; FEATURE_BIT and
 * FEATURE_DETECTORS are projections of it, and each feature's fee is the
 * FEATURE_FEE_TAGS entry it names. So these
 * tests do two jobs:
 *
 *   1. Pin the on-chain wire numbers (bit positions, fee tags) so a registry
 *      edit can't silently shift a published identifier.
 *   2. Prove every derived view, plus the engine and the encryption-forcing
 *      rule, stays faithful to the registry, including that the engine sums
 *      every fee.
 */

// The permanent wire identifiers, hard-coded: the registry is the source, this
// is the independent witness that a registry edit does not move them.
const EXPECTED_FEATURE_BIT = {
  httpLb: 8,
  tcpLb: 9,
  dnsLb: 10,
  customDomains: 11,
  managedCerts: 12,
  stickySessions: 13,
  backendTls: 14,
  dataCenter: 15,
  mesh: 16,
  networkSharing: 17,
  contentBlobs: 18,
  telemetry: 19,
  gracefulShutdown: 20,
  preStop: 21,
  contentSlots: 22,
  namedReplicas: 23,
  appRelationships: 24,
};

const EXPECTED_FEATURE_FEE_TAGS = {
  httpLbFee: 128,
  tcpLbFee: 129,
  customDomainRate: 130,
  managedCertRate: 131,
  backendTlsFee: 132,
  stickySessionFee: 133,
  dataCenterFee: 134,
  geoRestrictFee: 135,
  encryptedSpecFee: 136,
  gracefulShutdownFee: 137,
  preStopFee: 138,
  telemetryFee: 139,
  meshFee: 140,
  contentBlobsFee: 141,
  dnsLbFee: 142,
  syncFee: 143,
  networkSharingFee: 144,
  contentSlotsFee: 145,
  namedReplicasFee: 146,
  appRelationshipsFee: 147,
};

// Features detected and priced but intentionally NOT gated (no bit). Always-on
// core with no plausible off-switch; gating them would make group 0 load-bearing.
const EXPECTED_UNGATED = ['encryptedSpec', 'geoRestrict', 'sync'];

// The billing/display buckets a feature may belong to. Mirrors the breakdown
// taxonomy carried onto each leaf.
const ALLOWED_GROUPS = new Set([
  'loadBalancing', 'placement', 'lifecycle', 'security', 'platform', 'storage',
]);

describe('feature registry integrity', () => {
  it('every entry has the required fields with valid types', () => {
    for (const e of FEATURE_REGISTRY) {
      expect(e.key, 'key').to.be.a('string').and.not.be.empty;
      expect(ALLOWED_GROUPS.has(e.group), `${e.key}: group "${e.group}"`).to.equal(true);
      expect(['flat', 'perUnit'], `${e.key}: feeKind`).to.include(e.feeKind);
      expect(e.units, `${e.key}: units`).to.be.a('function');
      expect(e.feeTag, `${e.key}: feeTag`).to.be.a('number');
      expect(e.feeTagName, `${e.key}: feeTagName`).to.be.a('string').and.not.be.empty;
      expect(e.featureBit === null || typeof e.featureBit === 'number', `${e.key}: featureBit`).to.equal(true);
    }
  });

  it('keys, fee tags, fee-tag names, and bits are each unique', () => {
    const keys = FEATURE_REGISTRY.map((e) => e.key);
    const feeTags = FEATURE_REGISTRY.map((e) => e.feeTag);
    const feeTagNames = FEATURE_REGISTRY.map((e) => e.feeTagName);
    const bits = FEATURE_REGISTRY.filter((e) => e.featureBit != null).map((e) => e.featureBit);
    expect(new Set(keys).size, 'duplicate keys').to.equal(keys.length);
    expect(new Set(feeTags).size, 'duplicate fee tags').to.equal(feeTags.length);
    expect(new Set(feeTagNames).size, 'duplicate fee-tag names').to.equal(feeTagNames.length);
    expect(new Set(bits).size, 'duplicate bits').to.equal(bits.length);
  });

  it('fee tags sit in the feature range and bits in a 32-bit bitmap', () => {
    for (const e of FEATURE_REGISTRY) {
      expect(e.feeTag, `${e.key}: feeTag in feature range`).to.be.within(128, 255);
      if (e.featureBit != null) {
        expect(e.featureBit, `${e.key}: bit in range`).to.be.within(0, 31);
      }
    }
  });

  it('only customDomains and managedCerts are per-unit priced', () => {
    const perUnit = FEATURE_REGISTRY.filter((e) => e.feeKind === 'perUnit').map((e) => e.key).sort();
    expect(perUnit).to.deep.equal(['customDomains', 'managedCerts']);
  });
});

describe('wire identifiers are pinned (re-homing did not shift a number)', () => {
  it('FEATURE_BIT equals the permanent bit map', () => {
    expect(FEATURE_BIT).to.deep.equal(EXPECTED_FEATURE_BIT);
  });

  it('the feature-fee tag table equals the permanent tag map', () => {
    expect(FEATURE_FEE_TAGS).to.deep.equal(EXPECTED_FEATURE_FEE_TAGS);
  });

  it('TAG_BY_NAME carries every feature fee tag', () => {
    for (const [name, tag] of entriesOf(EXPECTED_FEATURE_FEE_TAGS)) {
      expect(TAG_BY_NAME[name], `${name}`).to.equal(tag);
    }
  });
});

describe('derived views project faithfully from the registry', () => {
  it('FEATURE_DETECTORS has exactly one entry per registry feature', () => {
    const detectorKeys = Object.keys(FEATURE_DETECTORS).sort();
    const registryKeys = FEATURE_REGISTRY.map((e) => e.key).sort();
    expect(detectorKeys).to.deep.equal(registryKeys);
  });

  it('FEATURE_BIT contains exactly the gated (non-null bit) features', () => {
    const gated = FEATURE_REGISTRY.filter((e) => e.featureBit != null).map((e) => e.key).sort();
    expect(Object.keys(FEATURE_BIT).sort()).to.deep.equal(gated);
  });

  it('the ungated features are exactly the always-on core', () => {
    const ungated = FEATURE_REGISTRY.filter((e) => e.featureBit == null).map((e) => e.key).sort();
    expect(ungated).to.deep.equal([...EXPECTED_UNGATED].sort());
  });

  it('exposes the ungated core via the UNGATED_FEATURES export', () => {
    expect([...UNGATED_FEATURES].sort()).to.deep.equal([...EXPECTED_UNGATED].sort());
  });

  it('FEATURE_PARENT and FEATURE_REQUIRES_ANY project from the entries', () => {
    const parents = Object.fromEntries(
      FEATURE_REGISTRY.filter((e) => e.parent != null).map((e) => [e.key, e.parent]),
    );
    const requiresAny = Object.fromEntries(
      FEATURE_REGISTRY.filter((e) => Array.isArray(e.requiresAny)).map((e) => [e.key, e.requiresAny]),
    );
    expect(FEATURE_PARENT).to.deep.equal(parents);
    expect(FEATURE_REQUIRES_ANY).to.deep.equal(requiresAny);
  });

  it('every gated feature is detectable', () => {
    const missing = Object.keys(FEATURE_BIT).filter((name) => !(name in FEATURE_DETECTORS));
    expect(missing, `gated but undetectable: ${missing.join(', ')}`).to.deep.equal([]);
  });
});

describe('detector behavior', () => {
  it('detects every feature from two representative specs', () => {
    const detected = new Set();
    for (const spec of [allFeaturesSpec(), allFeaturesSpec({ synced: true })]) {
      // encryptedSpec keys on the real encryption bit (isEncrypted), not a field.
      const inputs = extractPricingInputs(spec, { isEncrypted: true });
      for (const [name, detector] of Object.entries(FEATURE_DETECTORS)) {
        if (detector(inputs)) detected.add(name);
      }
    }
    const expected = new Set(Object.keys(FEATURE_DETECTORS));
    const missing = [...expected].filter((n) => !detected.has(n));
    expect(missing, `expected but undetected: ${missing.join(', ')}`).to.deep.equal([]);
  });
});

describe('a launch config can set a price for every feature', () => {
  // The engine pairing below catches a fee the engine never sums. This catches the
  // step before it: a fee nobody can SET, because the bootstrap schema has no slot
  // for it. `price` is additionalProperties:false, so an unlisted fee is not merely
  // undocumented — a config carrying it is rejected outright, and the feature is
  // silently free forever with no way to price it.
  //
  // Both lists are maintained by hand; this holds them to each other.

  const bootstrapSchema = JSON.parse(
    readFileSync(new URL('../../config/bootstrap-schema.json', import.meta.url), 'utf8'),
  );
  const priceSlots = new Set(Object.keys(bootstrapSchema.properties.price.properties));

  it('has a price slot for every feature in the registry', () => {
    const missing = FEATURE_REGISTRY.map((e) => e.feeTagName).filter((n) => !priceSlots.has(n));
    expect(missing, 'features with no way to set a fee').to.deep.equal([]);
  });

  it('has no fee slot that no feature claims', () => {
    // Commodity rates are priced per unit of resource, not per feature, so they are
    // the only price keys that legitimately match no registry entry.
    const COMMODITY = new Set([
      'cpuRate', 'memoryRate', 'storageRate', 'stdPortRate', 'premPortRate',
      'staticIpRate', 'minPrice', 'minPriceFluxSats', 'standardPeriodSeconds',
    ]);
    /** @type {Set<string>} */
    const claimed = new Set(FEATURE_REGISTRY.map((e) => e.feeTagName));
    const orphans = [...priceSlots].filter((k) => !claimed.has(k) && !COMMODITY.has(k));
    expect(orphans, 'fee slots belonging to no feature').to.deep.equal([]);
  });

  it('checks something — both sides are non-empty', () => {
    expect(FEATURE_REGISTRY.length).to.be.greaterThan(0);
    expect(priceSlots.size).to.be.greaterThan(FEATURE_REGISTRY.length);
  });
});

describe('engine consumes every feature fee tag', () => {
  // A fee tag can be defined and detected yet never summed by the engine — an
  // orphan that silently charges $0. For each feature fee tag, an engine with ONLY that fee
  // non-zero must move the feature subtotal for the spec that exercises the feature.
  // isEncrypted: true so the encryptedSpec fee — which keys on the real encryption
  // bit (ctx.isEncrypted), not a spec field — is exercisable.
  const ctx = { height: 1000, duration: 2640000, asOf: Date.parse('2026-01-01T00:00:00Z'), isEncrypted: true };
  for (const e of FEATURE_REGISTRY) {
    it(`sums ${e.feeTagName} into the feature subtotal`, async () => {
      const engine = new PricingEngine({
        commodityRates: {},
        featureFees: { [e.feeTagName]: 1_000_000 },
        modifiers: {},
      });
      const breakdown = await engine.price(allFeaturesSpec({ synced: e.key === 'sync' }), ctx);
      expect(
        breakdown.features.subtotal,
        `${e.feeTagName} is defined but the engine never sums it`,
      ).to.be.greaterThan(0);
    });
  }
});

describe('breakdown fixture cross-check (independent hand-computed expectations)', () => {
  // The independent witness:
  // drive every feature through the looped engine with each fee set to its own
  // tag number (distinct, so a mis-wired feeTagName is caught), and check the
  // result against expectations a human can verify. In allFeaturesSpec every
  // feature but one is present with exactly one unit, so each leaf subtotal
  // equals its unitFee, and the feature total is the sum of tag numbers
  // 128..147 less the absent one's: sync (143) in the spec with a named
  // replica, namedReplicas (146) in the synced one.
  const EXPECTED_FEATURE_SUBTOTAL = 2750 - 143; // 128 + 129 + ... + 147
  const EXPECTED_SYNCED_SUBTOTAL = 2750 - 146;
  const featureFees = Object.fromEntries(FEATURE_REGISTRY.map((e) => [e.feeTagName, e.feeTag]));
  const ctx = { height: 1000, duration: 2640000, asOf: Date.parse('2026-01-01T00:00:00Z'), isEncrypted: true };

  it('projects one applied leaf per feature with the right shape and subtotal', async () => {
    const engine = new PricingEngine({ commodityRates: {}, featureFees, modifiers: {} });
    const { byKey } = (await engine.price(allFeaturesSpec(), ctx)).features;
    const synced = (await engine.price(allFeaturesSpec({ synced: true }), ctx)).features.byKey;
    expect(Object.keys(byKey).sort()).to.deep.equal(FEATURE_REGISTRY.map((e) => e.key).sort());
    for (const e of FEATURE_REGISTRY) {
      const leaf = e.key === 'sync' ? synced.sync : byKey[e.key];
      expect(leaf.kind, `${e.key}.kind`).to.equal(e.feeKind);
      expect(leaf.group, `${e.key}.group`).to.equal(e.group);
      expect(leaf.applies, `${e.key}.applies`).to.equal(true);
      expect(leaf.units, `${e.key}.units`).to.equal(1);
      expect(leaf.unitFee, `${e.key}.unitFee`).to.equal(e.feeTag);
      expect(leaf.subtotal, `${e.key}.subtotal`).to.equal(e.feeTag);
    }
  });

  it('sums the feature subtotal to the hand-computed total', async () => {
    const engine = new PricingEngine({ commodityRates: {}, featureFees, modifiers: {} });
    const subtotalOf = async (/** @type {ReturnType<typeof allFeaturesSpec>} */ spec) => (await engine.price(spec, ctx)).features.subtotal;
    expect(await subtotalOf(allFeaturesSpec())).to.equal(EXPECTED_FEATURE_SUBTOTAL);
    expect(await subtotalOf(allFeaturesSpec({ synced: true }))).to.equal(EXPECTED_SYNCED_SUBTOTAL);
  });

  // The perUnit count-scaling path (customDomains units > 1) is covered by the
  // "prices custom domains per-domain" test in PricingEngine.test.js.
});

describe('feature tree (FEATURE_PARENT / FEATURE_REQUIRES_ANY)', () => {
  it('every parent edge connects two gated features', () => {
    for (const [child, parent] of Object.entries(FEATURE_PARENT)) {
      expect(child in FEATURE_BIT, `child "${child}" is not gated`).to.equal(true);
      expect(parent in FEATURE_BIT, `parent "${parent}" is not gated`).to.equal(true);
    }
  });

  it('every requires-any feature and host is gated', () => {
    for (const [feature, hosts] of Object.entries(FEATURE_REQUIRES_ANY)) {
      expect(feature in FEATURE_BIT, `"${feature}" is not gated`).to.equal(true);
      for (const host of hosts) {
        expect(host in FEATURE_BIT, `host "${host}" is not gated`).to.equal(true);
      }
    }
  });

  it('a feature has at most one kind of structural edge', () => {
    const both = Object.keys(FEATURE_PARENT).filter((f) => f in FEATURE_REQUIRES_ANY);
    expect(both, `features with both a parent and requires-any: ${both.join(', ')}`)
      .to.deep.equal([]);
  });

  it('the parent tree is acyclic (ancestorsOf terminates for every feature)', () => {
    for (const feature of Object.keys(FEATURE_BIT)) {
      const ancestors = ancestorsOf(feature);
      expect(ancestors, `"${feature}" appears in its own ancestor chain`)
        .to.not.include(feature);
      expect(new Set(ancestors).size).to.equal(ancestors.length);
    }
  });
});

describe('encryption-forcing cross-check (registry vs flux-spec)', () => {
  it('every flux-spec forcing name is either a known feature or a known non-feature', () => {
    for (const name of ENCRYPTION_FORCING_FEATURES) {
      const accounted = name in FORCING_NAME_TO_FEATURE || NON_FEATURE_FORCING.includes(name);
      expect(accounted, `forcing name "${name}" is neither mapped to a feature nor listed as a non-feature`).to.equal(true);
    }
  });

  it('non-feature forcing names have no registry entry', () => {
    /** @type {Set<string>} */
    const keys = new Set(FEATURE_REGISTRY.map((e) => e.key));
    for (const name of NON_FEATURE_FORCING) {
      expect(keys.has(name), `"${name}" should not be a registry feature`).to.equal(false);
    }
  });

  it('each forcing feature exists and carries forcesEncryption', () => {
    for (const [forcingName, key] of Object.entries(FORCING_NAME_TO_FEATURE)) {
      const entry = FEATURE_REGISTRY.find((e) => e.key === key);
      expect(entry, `forcing "${forcingName}" maps to missing feature "${key}"`).to.exist;
      expect(entry?.forcesEncryption, `${key} (for forcing "${forcingName}") must set forcesEncryption`).to.equal(true);
    }
  });

  it('no registry feature flags forcesEncryption without a forcing-name mapping', () => {
    /** @type {Set<import('../../src/features/types.js').FeatureKey>} */
    const mapped = new Set(Object.values(FORCING_NAME_TO_FEATURE));
    const stray = FEATURE_REGISTRY.filter((e) => e.forcesEncryption === true && !mapped.has(e.key)).map((e) => e.key);
    expect(stray, `forcesEncryption set but unmapped: ${stray.join(', ')}`).to.deep.equal([]);
  });
});

describe('Arcane-requiring cross-check (registry vs flux-spec)', () => {
  it('every flux-spec Arcane-requiring name maps to a registry feature', () => {
    for (const name of ARCANE_REQUIRING_FEATURES) {
      expect(name in ARCANE_NAME_TO_FEATURE,
        `Arcane-requiring name "${name}" has no feature mapping`).to.equal(true);
    }
  });

  it('the mapping carries no name outside the flux-spec list', () => {
    for (const name of Object.keys(ARCANE_NAME_TO_FEATURE)) {
      expect([...ARCANE_REQUIRING_FEATURES],
        `mapped name "${name}" is not in flux-spec's ARCANE_REQUIRING_FEATURES`).to.include(name);
    }
  });

  it('each mapped feature exists and carries requiresArcane', () => {
    for (const [arcaneName, key] of Object.entries(ARCANE_NAME_TO_FEATURE)) {
      const entry = FEATURE_REGISTRY.find((e) => e.key === key);
      expect(entry, `Arcane-requiring "${arcaneName}" maps to missing feature "${key}"`).to.exist;
      expect(entry?.requiresArcane, `${key} (for "${arcaneName}") must set requiresArcane`).to.equal(true);
    }
  });

  it('no registry feature flags requiresArcane without a mapping, except envelope-level encryptedSpec', () => {
    /** @type {Set<import('../../src/features/types.js').FeatureKey>} */
    const mapped = new Set(Object.values(ARCANE_NAME_TO_FEATURE));
    // encryptedSpec is an envelope property, not a spec field — enforced
    // intrinsically by RegisteredSpec.requiresArcane(), so it carries the
    // flag without a spec-side name.
    const stray = FEATURE_REGISTRY
      .filter((e) => e.requiresArcane === true && !mapped.has(e.key) && e.key !== 'encryptedSpec')
      .map((e) => e.key);
    expect(stray, `requiresArcane set but unmapped: ${stray.join(', ')}`).to.deep.equal([]);
  });

  it('encryptedSpec itself carries requiresArcane', () => {
    const entry = FEATURE_REGISTRY.find((e) => e.key === 'encryptedSpec');
    expect(entry?.requiresArcane).to.equal(true);
  });
});

/**
 * Build a real FluxAppSpecV9 instance that exercises every known feature.
 * Kept in the test file (not a shared fixtures module) because its purpose is
 * specifically to pin the detector table against the full feature universe.
 * Each component is deliberately loaded with features that don't belong together
 * in a real deployment (e.g. both HAProxy and PowerDNS LB) — it exists only to
 * hit every detector. A pinned app syncs nothing, so one spec cannot hold every
 * feature: this one has a named replica, or syncs its storage where `synced`.
 * @param {{synced?: boolean}} [options]
 */
function allFeaturesSpec({ synced = false } = {}) {
  // Several gated features force encryption (telemetry carries an API key), and
  // entitlement is a separate question from confidentiality — these specs are
  // the private kind, so they come through the private door.
  return FluxAppSpecV9.fromPrivateSubmission({
    version: 9,
    name: 'all-features',
    description: 'exercises every feature detector',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 1,
    ttl: 2592000,
    contacts: { email: ['test@example.com'] },
    placement: {
      dataCenter: true,
      geoAllow: [{ continent: 'EU' }],
    },
    // One named replica pinned to one node — exercises namedReplicas. The names
    // live in the sealed assignment, and placement's identity set, `mode` and
    // `instances` are all derived from it, so submitting the assignment is the
    // whole pinning declaration.
    ...(synced ? {} : { assignment: { targetIps: { '1.2.3.4': ['s1'] } } }),
    telemetry: { provider: 'datadog', apiKey: 'abc123def456' },
    network: { mesh: true },
    dependencies: { 'companion-app': { network: true, onRemove: 'detach' } },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 500,
        imageAuth: 'docker-auth-token',
        rootFsGb: 1,
        persistentStorage: {
          sizeGb: 5,
          mounts: {
            '/data': {
              source: 'data',
              destination: '/data',
              type: 'file',
              contentRef: { hash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
            },
            '/etc/app.conf': {
              source: 'appconf',
              destination: '/etc/app.conf',
              type: 'file',
              contentSlot: 'app-config',
              onUpdate: { action: 'restart' },
            },
          },
          ...(synced ? { sync: { mode: 'activeStandby' } } : {}),
        },
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
          tcp: { containerPort: 8080, hostPort: 31001 },
          dns: { containerPort: 5353, hostPort: 31002 },
        },
        loadBalancing: {
          http: {
            provider: 'haproxy',
            mode: 'http',
            customDomains: ['example.com'],
            managedCertificates: true,
            backendTls: { verify: 'required' },
            stickySessions: { cookieName: 'APPSRV', maxIdle: '30m', maxLife: '8h' },
          },
          tcp: {
            provider: 'haproxy',
            mode: 'tcp',
          },
          // failover, not roundRobin: where this component syncs activeStandby,
          // only one instance of it ever runs and publishing every address
          // would name stopped containers. The dnsLb feature keys on the
          // provider, so the strategy does not change what this test detects.
          dns: {
            provider: 'powerdns',
            strategy: 'failover',
            ttl: 60,
          },
        },
        shutdown: { gracefulTimeout: 300 },
        preStop: { type: 'exec', cmd: ['/bye'], timeout: 30 },
      },
    },
  }, { chain: Chain.MAIN });
}

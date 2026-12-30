import { assert, expect } from 'chai';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../../src/ValidationError.js';
import { CODES } from '../../src/errorCodes.js';
import { Chain } from '../../src/Chain.js';

// Named-replica placement + per-replica overrides. Replica placement is split:
// the sealed `assignment` owns the name->node map (the source of truth), while
// the cleartext `placement` carries only the derived identity set + `mode`, and
// the spec-level `instances` is the derived replica count. This file exercises
// the derive step (submission), the consistency invariant (submission AND
// canonical/decrypt), effective-component resolution, and the canonical/sparse
// roundtrips.

const OUTPOINT = 'a'.repeat(64) + ':0';

// ── Helpers ──────────────────────────────────────────────────────────────

/** @typedef {import('../../src/v9Types.js').V9Submission} V9Submission */
/** @typedef {import('../../src/v9Types.js').AppComponentV9Wire} AppComponentV9Wire */
/** @typedef {import('../../src/v9Types.js').PersistentStorageWire} PersistentStorageWire */
/** @typedef {import('../../src/v9Types.js').ReplicaOverrideData} ReplicaOverrideData */
/**
 * A submission whose `web` component and its storage are present, so a case can reach into them.
 * @typedef {V9Submission & {components: {web: AppComponentV9Wire & {persistentStorage: PersistentStorageWire}}}} MinimalSubmission
 */
/**
 * A component carrying per-replica overrides, so a case can reach into them.
 * @typedef {AppComponentV9Wire & {persistentStorage: PersistentStorageWire, replicaOverrides: {[name: string]: ReplicaOverrideData}}} GameServer
 */
/**
 * A submission whose `gameserver` component carries per-replica overrides.
 * @typedef {V9Submission & {components: {gameserver: GameServer}}} DingoSubmission
 */

/**
 * @overload
 * @param {Partial<Omit<V9Submission, 'components'>>} [overrides]
 * @returns {MinimalSubmission}
 */
/**
 * @overload
 * @param {Partial<V9Submission>} overrides
 * @returns {V9Submission}
 */
/**
 * @param {Partial<V9Submission>} [overrides]
 * @returns {V9Submission}
 */
function minimalSpec(overrides = {}) {
  return {
    version: 9,
    name: 'my-app',
    description: 'Test app',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        description: 'Web server',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
        },
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
        },
      },
    },
    ...overrides,
  };
}

// Three named replicas co-located on one node, the game port overridden on
// two of them — the game-server density deployment the feature exists for.
// The names live in the sealed `assignment`; `instances`/`placement` derive.
/**
 * @param {Partial<Omit<V9Submission, 'components'>>} [overrides]
 * @returns {DingoSubmission}
 */
function dingoSpec(overrides = {}) {
  /** @type {GameServer} */
  const gameserver = {
    name: 'gameserver',
    description: 'Game server',
    image: 'example/game:v1',
    cpu: 0.5,
    memory: 300,
    rootFsGb: 2,
    persistentStorage: {
      sizeGb: 10,
      mounts: { '/data': { source: 'data', destination: '/data' } },
    },
    ports: {
      game: { containerPort: 35000, hostPort: 35000, protocol: 'udp' },
    },
    env: { LOG: 'SEND' },
    replicaOverrides: {
      s2: { ports: { game: { hostPort: 35001 } } },
      s3: { ports: { game: { hostPort: 35002 } } },
    },
  };
  /** @type {DingoSubmission} */
  const base = {
    ...minimalSpec({ assignment: { targetIps: { '203.0.113.7': ['s1', 's2', 's3'] } } }),
    components: { gameserver },
  };
  delete base.instances; // derived from the replica names
  return { ...base, ...overrides };
}

/** @param {unknown} blob */
function errorsOf(blob) {
  try {
    FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
    return [];
  } catch (e) {
    if (e instanceof ValidationError) return e.errors;
    throw e;
  }
}

/** @param {unknown} blob */
function messagesOf(blob) {
  return errorsOf(blob).map((e) => e.message).join('\n');
}

// WHICH rule refused: asserted on `code`, the field that is contract.
/** @param {unknown} blob */
function codesOf(blob) {
  return errorsOf(blob).map((e) => e.code);
}

// Round-trip a valid submission to canonical, mutate a derived projection, and
// re-parse — the path that catches drift/tamper of a signed cleartext field.
/**
 * @param {unknown} blob
 * @param {(canonical: ReturnType<FluxAppSpecV9['toCanonical']>) => void} mutate
 */
function canonicalErrorsAfter(blob, mutate) {
  const canon = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN }).toCanonical();
  mutate(canon);
  try {
    FluxAppSpecV9.fromCanonical(canon, { chain: Chain.MAIN });
    return [];
  } catch (e) {
    if (e instanceof ValidationError) return e.errors;
    throw e;
  }
}

/**
 * @param {unknown} blob
 * @param {(canonical: ReturnType<FluxAppSpecV9['toCanonical']>) => void} mutate
 */
function canonicalCodesAfter(blob, mutate) {
  return canonicalErrorsAfter(blob, mutate).map((e) => e.code);
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('FluxAppSpecV9 — named replicas and overrides', () => {
  describe('instances derivation (pinned mode)', () => {
    it('derives instances from the total replica-name count', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      expect(spec.instances).to.equal(3);
      expect(spec.toCanonical().instances).to.equal(3);
    });

    it('derives across both typed assignment maps', () => {
      const blob = minimalSpec({
        assignment: {
          targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s2'] },
          targetOutpoints: { [OUTPOINT]: ['s3'] },
        },
      });
      delete blob.instances;
      expect(FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN }).instances).to.equal(3);
    });

    it('accepts authored instances that agree with the count', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec({ instances: 3 }), { chain: Chain.MAIN });
      expect(spec.instances).to.equal(3);
    });

    it('rejects authored instances that disagree with the count', () => {
      expect(codesOf(dingoSpec({ instances: 5 }))).to.include(CODES.INSTANCES_REPLICA_MISMATCH);
    });

    it('still requires instances for a candidate placement', () => {
      const blob = minimalSpec({ placement: { targetIps: ['1.2.3.4'] } });
      delete blob.instances;
      expect(messagesOf(blob)).to.include('instances is required');
    });

    it('still requires instances for an untargeted spec', () => {
      const blob = minimalSpec();
      delete blob.instances;
      expect(messagesOf(blob)).to.include('instances is required');
    });

    it('candidate placement with authored instances stays valid', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        instances: 2,
        placement: { targetIps: ['1.2.3.4', '5.6.7.8', '9.9.9.9'] },
      }), { chain: Chain.MAIN });
      expect(spec.instances).to.equal(2);
      expect(spec.placement.mode()).to.equal('candidate');
    });
  });

  describe('derive step (cleartext projections of the assignment)', () => {
    it('derives placement.mode, the sorted identity set, and instances when the author omits them', () => {
      const blob = minimalSpec({
        // keys authored out of order — the derived identity set is sorted
        assignment: { targetIps: { '198.51.100.12': ['k3'], '198.51.100.11': ['k1'] } },
      });
      delete blob.instances;
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      expect(spec.placement.mode()).to.equal('pinned');
      expect(spec.placement.targetIps).to.deep.equal(['198.51.100.11', '198.51.100.12']);
      expect(spec.placement.targetOperators).to.deep.equal([]);
      expect(spec.instances).to.equal(2);
    });

    it('leaves candidate identities authored, derives mode candidate', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        instances: 2,
        placement: { targetOperators: ['pubkey1'] },
      }), { chain: Chain.MAIN });
      expect(spec.placement.mode()).to.equal('candidate');
      expect(spec.placement.targetOperators).to.deep.equal(['pubkey1']);
    });

    it('derives mode none for an untargeted spec', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.placement.mode()).to.equal('none');
      expect(spec.placement.targetIps).to.deep.equal([]);
    });

    it('accepts an author-supplied identity set/mode/instances that agree with the assignment', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s2'] } },
        placement: { targetIps: ['1.2.3.4', '5.6.7.8'], mode: 'pinned' },
        instances: 2,
      }), { chain: Chain.MAIN });
      expect(spec.placement.mode()).to.equal('pinned');
      expect(spec.instances).to.equal(2);
    });
  });

  describe('mode & identity-set consistency invariant', () => {
    it('rejects an authored placement.mode that disagrees with the assignment', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'] } },
        placement: { mode: 'candidate' },
      });
      delete blob.instances;
      expect(codesOf(blob)).to.include(CODES.PLACEMENT_MODE_MISMATCH);
    });

    it('rejects an authored identity set that disagrees with the assignment keys', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'] } },
        placement: { targetIps: ['9.9.9.9'] },
      });
      delete blob.instances;
      expect(codesOf(blob)).to.include(CODES.PLACEMENT_IDENTITY_MISMATCH);
    });

    it('rejects operator targeting on a pinned app (an operator key cannot pin)', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'] } },
        placement: { targetOperators: ['pubkey1'] },
      });
      delete blob.instances;
      expect(messagesOf(blob)).to.include('cannot pin named replicas');
    });

    it('rejects a candidate placement whose authored mode claims pinned', () => {
      const blob = minimalSpec({
        instances: 2,
        placement: { targetIps: ['1.2.3.4', '5.6.7.8'], mode: 'pinned' },
      });
      expect(codesOf(blob)).to.include(CODES.PLACEMENT_MODE_MISMATCH);
    });

    it('catches a tampered placement.mode on the canonical/decrypt path', () => {
      const blob = dingoSpec();
      expect(canonicalCodesAfter(blob, (c) => { c.placement.mode = 'candidate'; }))
        .to.include(CODES.PLACEMENT_MODE_MISMATCH);
    });

    it('catches a tampered identity set on the canonical/decrypt path', () => {
      const blob = dingoSpec();
      expect(canonicalCodesAfter(blob, (c) => { c.placement.targetIps = ['9.9.9.9']; }))
        .to.include(CODES.PLACEMENT_IDENTITY_MISMATCH);
    });

    it('catches a tampered instances count on the canonical/decrypt path', () => {
      const blob = dingoSpec();
      expect(canonicalCodesAfter(blob, (c) => { c.instances = 7; }))
        .to.include(CODES.INSTANCES_REPLICA_MISMATCH);
    });
  });

  describe('replica names', () => {
    it('rejects a name declared on two nodes', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s1'] } },
      });
      delete blob.instances;
      expect(messagesOf(blob)).to.include('duplicate replica name "s1"');
    });

    it('addresses a duplicate replica name against the assignment field', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s1'] } },
      });
      delete blob.instances;
      const dup = errorsOf(blob).find((e) => e.code === CODES.DUPLICATE_VALUE
        && e.message.includes('duplicate replica name'));
      expect(dup?.path).to.deep.equal(['assignment', 'targetIps', '5.6.7.8']);
      // The node key is one whole segment even though it renders bracketed.
      expect(dup?.field).to.equal('assignment.targetIps["5.6.7.8"]');
      expect(dup?.meta?.['firstDeclaredAt']).to.deep.equal(['assignment', 'targetIps', '1.2.3.4']);
    });

    it('schema rejects duplicate names within one entry', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1', 's1'] } },
      });
      delete blob.instances;
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('schema rejects malformed replica names', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['S1'] } },
      });
      delete blob.instances;
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('schema rejects an underscore in a replica name; hyphens stay legal', () => {
      // The replica name is appended to the container identifier
      // ({comp}_{app}_{replica}), whose segments join on '_' - an underscore
      // inside a name would make the encoded form ambiguous.
      const underscored = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s_1'] } },
      });
      delete underscored.instances;
      expect(errorsOf(underscored)).to.not.be.empty;

      const hyphenated = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s-1'] } },
      });
      delete hyphenated.instances;
      expect(errorsOf(hyphenated)).to.be.empty;
    });
  });

  describe('typed key patterns (schema)', () => {
    it('rejects an outpoint key under assignment.targetIps', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { [OUTPOINT]: ['s1'] } },
      });
      delete blob.instances;
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('rejects an IP key under assignment.targetOutpoints', () => {
      const blob = minimalSpec({
        assignment: { targetOutpoints: { '1.2.3.4': ['s1'] } },
      });
      delete blob.instances;
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('accepts ip:port keys under assignment.targetIps', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4:16127': ['s1'] } },
      });
      delete blob.instances;
      expect(FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN }).instances).to.equal(1);
    });
  });

  describe('replicaOverrides coherence', () => {
    it('rejects an override for an undeclared replica', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s9'] = { ports: { game: { hostPort: 35009 } } };
      expect(messagesOf(blob)).to.include('"s9" is not a declared replica name');
    });

    it('rejects an override port that does not exist on the component', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s2'] = { ports: { metrics: { hostPort: 35001 } } };
      expect(messagesOf(blob)).to.include('port "metrics" does not exist');
    });

    it('schema rejects non-allowlisted override fields (image)', () => {
      const blob = dingoSpec();
      // @ts-expect-error a caller in plain JavaScript can override a field no replica may change
      blob.components.gameserver.replicaOverrides['s2'] = { image: 'evil:latest' };
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('schema rejects containerPort/protocol in an override port struct', () => {
      const blob = dingoSpec();
      // @ts-expect-error a caller in plain JavaScript can override a port's container side
      blob.components.gameserver.replicaOverrides['s2'] = { ports: { game: { hostPort: 35001, containerPort: 9 } } };
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('schema rejects null env override values (no delete-a-var semantics)', () => {
      const blob = dingoSpec();
      // @ts-expect-error a caller in plain JavaScript can unset a variable with null
      blob.components.gameserver.replicaOverrides['s2'] = { env: { LOG: null } };
      expect(errorsOf(blob)).to.not.be.empty;
    });

    it('rejects a banned hostPort in an override', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s2'] = { ports: { game: { hostPort: 16150 } } };
      expect(messagesOf(blob)).to.include('reserved for FluxOS');
    });

    it('accepts env-only overrides', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s2'] } },
      });
      delete blob.instances;
      blob.components.web.replicaOverrides = { s2: { env: { ROLE: 'standby' } } };
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      expect(spec.getComponent('web')?.effectiveForReplica('s2').env).to.deep.equal({ ROLE: 'standby' });
    });

    it('rejects replicaOverrides on a candidate/untargeted app (orphaned — no named replicas)', () => {
      const blob = minimalSpec();
      blob.components.web.replicaOverrides = { s1: { env: { ROLE: 'standby' } } };
      expect(messagesOf(blob)).to.include('"s1" is not a declared replica name');
    });
  });

  // A replica may vary only ITS OWN INSTANCE — which machine it runs on, which host port
  // it binds, what environment it sees. It may never vary anything describing the service
  // as a whole.
  //
  // The reason is downstream and structural, not stylistic: a load balancer renders one
  // BACKEND per routed port and one SERVER line per running instance. hostPort selects a
  // server's address, so it is per-replica by nature. Everything else in a loadBalancing
  // entry — balancing, healthCheck, timeouts, retries, stickySessions, backendTls,
  // maxConnectionsPerServer, scheme, managedCertificates, customDomains, drain — describes
  // the backend, which every replica of that port shares. Two replicas asking for
  // different values cannot both be honoured: there is exactly one backend to put them in,
  // so one replica's request would be silently discarded.
  //
  // The allowlist is deliberately framed as validation policy rather than structure — a
  // dial that may widen. These tests fix the one part of it that is NOT a dial. Widening
  // it with another server-scoped field is fine; adding a backend-scoped one is not, and
  // should fail here rather than surface as a warning on a load balancer months later.
  describe('the override allowlist stays server-scoped', () => {
    const componentSchema = () => FluxAppSpecV9.submissionSchema.$defs.component;
    const overrideEntry = () => componentSchema().properties.replicaOverrides.additionalProperties;

    it('allows exactly ports and env', () => {
      expect(Object.keys(overrideEntry().properties).sort()).to.deep.equal(['env', 'ports']);
    });

    it('admits no unlisted field', () => {
      expect(overrideEntry().additionalProperties).to.equal(false);
    });

    it('allows only hostPort within a port override', () => {
      expect(Object.keys(overrideEntry().properties.ports.additionalProperties.properties))
        .to.deep.equal(['hostPort']);
    });

    it('exposes no backend-scoped load-balancer field', () => {
      // Sourced from the schema so a NEW loadBalancing field is covered the day it lands,
      // without anyone remembering to extend a hand-written list here.
      const backendScoped = Object.keys(FluxAppSpecV9.submissionSchema.$defs.haproxyHttp.properties)
        .filter((field) => field !== 'provider' && field !== 'mode');
      expect(backendScoped).to.not.be.empty;
      expect(Object.keys(overrideEntry().properties)).to.not.have.members(backendScoped);
    });

    it('rejects a loadBalancing override outright', () => {
      const blob = dingoSpec();
      // @ts-expect-error a caller in plain JavaScript can override load balancing
      blob.components.gameserver.replicaOverrides['s2'] = { loadBalancing: { game: { balancing: 'leastconn' } } };
      expect(errorsOf(blob)).to.not.be.empty;
    });
  });

  describe('per-node effective checks', () => {
    it('the dingo spec validates: co-location with distinct effective ports', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      expect(spec.assignment.replicasFor({ ip: '203.0.113.7' })).to.deep.equal(['s1', 's2', 's3']);
    });

    it('rejects co-located replicas without port overrides (default port collides)', () => {
      const blob = dingoSpec();
      delete blob.components.gameserver.replicaOverrides['s2'];
      expect(messagesOf(blob)).to.include('effective hostPort collision');
    });

    it('rejects two overrides resolving to the same port on one node', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s3'] = { ports: { game: { hostPort: 35001 } } };
      expect(messagesOf(blob)).to.include('effective hostPort collision');
    });

    it('addresses the collision at the override that has to change, not the node', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s3'] = { ports: { game: { hostPort: 35001 } } };
      const clash = errorsOf(blob).find((e) => e.message.includes('effective hostPort collision'));
      expect(clash?.code).to.equal(CODES.DUPLICATE_VALUE);
      expect(clash?.path).to.deep.equal(
        ['components', 'gameserver', 'replicaOverrides', 's3', 'ports', 'game', 'hostPort'],
      );
      // The node the two land on is the context, and stays in meta — where it
      // does not collide with the replica-name uniqueness rule's own path.
      expect(clash?.meta?.['nodePath']).to.deep.equal(['assignment', 'targetIps', '203.0.113.7']);
      expect(clash?.meta?.['portKey']).to.equal('35001/udp');
    });

    it('allows the same default port on different nodes', () => {
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s2'] } },
      });
      delete blob.instances;
      expect(FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN }).instances).to.equal(2);
    });

    it('caps the EFFECTIVE env size per replica', () => {
      /** @type {Record<string, string>} */
      const bigEnv = {};
      for (let i = 0; i < 8; i++) bigEnv[`VAR${i}`] = 'x'.repeat(2000);
      const blob = minimalSpec({
        assignment: { targetIps: { '1.2.3.4': ['s1'], '5.6.7.8': ['s2'] } },
      });
      delete blob.instances;
      blob.components.web.env = bigEnv; // ~16 KB — passes the component cap
      blob.components.web.replicaOverrides = { s2: { env: { EXTRA: 'y'.repeat(2000) } } };
      expect(messagesOf(blob)).to.include('Effective environment variables too large for replica "s2"');
    });

    /** @type {Record<string, Record<string, string[]>>} */
    const PINNED = {
      'co-located on one node': { '1.2.3.4': ['s1', 's2'] },
      'on a node each': { '1.2.3.4': ['s1'], '5.6.7.8': ['s2'] },
      alone: { '1.2.3.4': ['s1'] },
    };
    for (const [where, targetIps] of Object.entries(PINNED)) {
      for (const mode of /** @type {const} */ (['sync', 'syncFirst', 'activeStandby'])) {
        it(`rejects ${mode} storage of named replicas ${where}, once`, () => {
          const blob = minimalSpec({ assignment: { targetIps } });
          delete blob.instances;
          blob.components.web.persistentStorage.sync = { mode };
          const refused = errorsOf(blob).filter((error) => error.path?.at(-1) === 'sync');
          expect(refused).to.have.length(1);
          expect(refused[0]).to.deep.include({
            path: ['components', 'web', 'persistentStorage', 'sync'],
            code: CODES.UNSUPPORTED_COMBINATION,
            meta: { replicas: Object.values(targetIps).flat().length },
          });
        });
      }
    }

    it('allows synced storage on an app placed by targets', () => {
      const blob = minimalSpec({ placement: { targetIps: ['1.2.3.4', '5.6.7.8'] }, instances: 2 });
      blob.components.web.persistentStorage.sync = { mode: 'sync' };
      expect(errorsOf(blob)).to.deep.equal([]);
    });
  });

  describe('effective component resolution', () => {
    it('merges the override port onto the component (containerPort/protocol kept)', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const eff = spec.getComponent('gameserver')?.effectiveForReplica('s2');
      expect(eff?.ports['game']?.toCanonical()).to.deep.equal({ containerPort: 35000, hostPort: 35001, protocol: 'udp' });
      expect(eff?.env).to.deep.equal({ LOG: 'SEND' });
      // The resolved view carries no overrides of its own — it IS the resolution.
      expect(eff?.replicaOverrides).to.deep.equal({});
    });

    it('a replica without an override entry rides the component defaults', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const eff = spec.getComponent('gameserver')?.effectiveForReplica('s1');
      expect(eff?.ports['game']?.hostPort).to.equal(35000);
    });

    it('an unnamed instance (null) is the component itself', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const eff = spec.getComponent('gameserver')?.effectiveForReplica(null);
      expect(eff?.ports['game']?.hostPort).to.equal(35000);
    });

    it('env merges per variable, replica wins', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s2'] = {
        ports: { game: { hostPort: 35001 } },
        env: { LOG: 'QUIET', EXTRA: '1' },
      };
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      expect(spec.getComponent('gameserver')?.effectiveForReplica('s2').env)
        .to.deep.equal({ LOG: 'QUIET', EXTRA: '1' });
    });

    // The interface has to be total: a caller cannot be expected to know
    // whether the replica it asked about carries an override before deciding
    // which methods it is allowed to call.
    it('is a component whether or not the replica has an override', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const comp = spec.getComponent('gameserver');
      assert.exists(comp);

      for (const eff of [comp.effectiveForReplica('s2'), comp.effectiveForReplica('s1')]) {
        expect(eff.constructor.name).to.equal('AppComponentV9');
        expect(eff.persistentStorage.constructor.name).to.equal('ComponentPersistentStorage');
        expect(eff.hasSyncthing).to.be.a('function');
        expect(eff.hostPorts).to.be.a('function');
        expect(eff.reservableHostDiskGb).to.be.a('function');
        expect(eff.getLoadBalancer).to.be.a('function');
      }
    });

    it('methods on the effective view read the merged values', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const comp = spec.getComponent('gameserver');
      assert.exists(comp);
      const overridden = comp.effectiveForReplica('s2');

      // s2 overrides the game hostPort; the component itself declares 35000.
      expect(comp?.hostPorts()).to.include(35000);
      expect(overridden.hostPorts()).to.include(35001);
      expect(overridden.hostPorts()).to.not.include(35000);
    });

    it('keeps loadBalancing on the effective view', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const comp = spec.getComponent('gameserver');
      assert.exists(comp);
      // loadBalancing rides a separate constructor argument rather than the
      // fields bag, so it is the field most easily dropped when the merged
      // view is rebuilt.
      expect(comp?.effectiveForReplica('s2').loadBalancing).to.deep.equal(comp.loadBalancing);
    });

    it('resolving an already-resolved view returns it unchanged', () => {
      const spec = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const eff = spec.getComponent('gameserver')?.effectiveForReplica('s2');
      // The view is a component, so it answers effectiveForReplica too — and
      // having no overrides of its own, it resolves to itself.
      expect(eff?.effectiveForReplica('s2')).to.equal(eff);
      expect(eff?.effectiveForReplica('s1')).to.equal(eff);
    });
  });

  describe('canonical form and roundtrips', () => {
    it('candidate/none canonical: empty placement arrays, mode, and a null assignment toggle', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      const c = spec.toCanonical();
      expect(c.placement.targetIps).to.deep.equal([]);
      expect(c.placement.targetOutpoints).to.deep.equal([]);
      expect(c.placement.targetOperators).to.deep.equal([]);
      expect(c.placement.mode).to.equal('none');
      expect(c.assignment).to.be.null;
      expect(c.components['web']?.replicaOverrides).to.deep.equal({});
    });

    it('pinned canonical: sorted identity set on placement, the name->node map on assignment', () => {
      const c = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN }).toCanonical();
      expect(c.placement.mode).to.equal('pinned');
      expect(c.placement.targetIps).to.deep.equal(['203.0.113.7']);
      expect(c.assignment).to.deep.equal({
        targetIps: { '203.0.113.7': ['s1', 's2', 's3'] },
        targetOutpoints: {},
      });
      expect(c.instances).to.equal(3);
    });

    it('sparse serialize omits empty placement/assignment and keeps populated ones', () => {
      const plain = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN }).serialize();
      expect(plain).to.not.have.property('placement');
      expect(plain).to.not.have.property('assignment');
      expect(plain.components['web']).to.not.have.property('replicaOverrides');

      const named = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN }).serialize();
      expect(named.placement?.targetIps).to.deep.equal(['203.0.113.7']);
      expect(named.placement?.mode).to.equal('pinned');
      expect(named.assignment?.targetIps).to.deep.equal({ '203.0.113.7': ['s1', 's2', 's3'] });
      expect(named.components['gameserver']?.replicaOverrides).to.deep.equal({
        s2: { ports: { game: { hostPort: 35001 } } },
        s3: { ports: { game: { hostPort: 35002 } } },
      });
    });

    it('fromSubmission → toCanonical → fromCanonical is signing-stable', () => {
      const first = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN });
      const second = FluxAppSpecV9.fromCanonical(first.toCanonical(), { chain: Chain.MAIN });
      expect(second.signingPayload()).to.equal(first.signingPayload());
    });

    it('deserialize roundtrips the sparse wire form (instances kept, still agrees)', () => {
      // serialize() keeps instances even though pinned mode could derive it —
      // stored sparse docs stay directly readable. deserialize revalidates
      // the agreement.
      const wire = FluxAppSpecV9.fromSubmission(dingoSpec(), { chain: Chain.MAIN }).serialize();
      expect(wire.instances).to.equal(3);
      const spec = FluxAppSpecV9.deserialize(wire, { chain: Chain.MAIN });
      expect(spec.instances).to.equal(3);
    });
  });

  describe('${FLUX_*} platform-variable references', () => {
    it('accepts references to declared ports (the advertised-port pattern)', () => {
      const blob = dingoSpec();
      blob.components.gameserver.env = { LOG: 'SEND', GAMESERVER_HOST_PORT_1: '${FLUX_PORT_game}' };
      expect(errorsOf(blob)).to.deep.equal([]);
    });

    it('accepts the static platform variables on any app', () => {
      const blob = minimalSpec();
      blob.components.web.env = {
        ADVERTISE: '${FLUX_NODE_HOST_IP}:${FLUX_PORT_http}',
        WHOAMI: '${FLUX_APP_NAME}',
      };
      expect(errorsOf(blob)).to.deep.equal([]);
    });

    it('rejects ${FLUX_REPLICA} on an untargeted (candidate/none) app', () => {
      const loose = minimalSpec();
      loose.components.web.env = { ROLE: '${FLUX_REPLICA}' };
      expect(messagesOf(loose)).to.include('${FLUX_REPLICA} does not resolve');
    });

    // FLUX_REPLICA resolves for a pinned (named-replica) app.
    it('accepts ${FLUX_REPLICA} under pinned placement', () => {
      const named = dingoSpec();
      named.components.gameserver.env = { ROLE: '${FLUX_REPLICA}' };
      expect(errorsOf(named)).to.deep.equal([]);
    });

    it('rejects a reference to a port that does not exist', () => {
      const blob = dingoSpec();
      blob.components.gameserver.env = { ADVERTISE: '${FLUX_PORT_metrics}' };
      expect(messagesOf(blob)).to.include('${FLUX_PORT_metrics} does not resolve');
    });

    it('rejects a bad reference in an override env value', () => {
      const blob = dingoSpec();
      blob.components.gameserver.replicaOverrides['s2'] = {
        ports: { game: { hostPort: 35001 } },
        env: { ADVERTISE: '${FLUX_PORT_nope}' },
      };
      expect(messagesOf(blob)).to.include('${FLUX_PORT_nope} does not resolve');
    });

    it('rejects a bad reference in secretEnvironment', () => {
      const blob = dingoSpec();
      blob.components.gameserver.secretEnvironment = { TOKEN_URL: 'https://x/${FLUX_PORT_ghost}' };
      expect(messagesOf(blob)).to.include('${FLUX_PORT_ghost} does not resolve');
    });

    it('ignores non-FLUX ${...} tokens (not our namespace)', () => {
      const blob = minimalSpec();
      blob.components.web.env = { SHELLISH: '${HOME}/data' };
      expect(errorsOf(blob)).to.deep.equal([]);
    });
  });

  describe('replica-count cap', () => {
    it('rejects a named total beyond the instances maximum', () => {
      // 51 + 50 names across two nodes — each entry passes the schema's
      // per-array cap, the TOTAL exceeds maxInstances. A portless component
      // keeps the co-location port rule out of the picture.
      const blob = minimalSpec({
        assignment: {
          targetIps: {
            '1.2.3.4': Array.from({ length: 51 }, (_, i) => `a${i}`),
            '5.6.7.8': Array.from({ length: 50 }, (_, i) => `b${i}`),
          },
        },
      });
      delete blob.instances;
      delete blob.components.web.ports;
      expect(codesOf(blob)).to.include(CODES.REPLICA_COUNT_EXCEEDED);
    });
  });
});

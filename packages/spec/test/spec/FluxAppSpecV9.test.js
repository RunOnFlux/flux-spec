import { assert, expect } from 'chai';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { FluxAppSpecBase } from '../../src/spec/FluxAppSpecBase.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { ValidationError } from '../../src/ValidationError.js';
import { CODES } from '../../src/errorCodes.js';
import { meshComponentSlot } from '../../src/mesh.js';
import { DatadogTelemetry } from '../../src/telemetry/DatadogTelemetry.js';
import { OtlpTelemetry } from '../../src/telemetry/OtlpTelemetry.js';
import { Chain } from '../../src/Chain.js';


// ── Helpers ──────────────────────────────────────────────────────────────

/** @typedef {import('../../src/v9Types.js').V9Submission} V9Submission */
/** @typedef {import('../../src/v9Types.js').AppComponentV9Wire} AppComponentV9Wire */
/** @typedef {import('../../src/v9Types.js').PersistentStorageWire} PersistentStorageWire */
/**
 * A submission whose `web` component and its storage are present, so a case can reach into them.
 * @typedef {V9Submission & {components: {web: AppComponentV9Wire & {persistentStorage: PersistentStorageWire}}}} MinimalSubmission
 */

/**
 * Read the top-level object keys out of canonical JSON text, in emitted
 * order. Parsing the text would discard that order, which is the property
 * under test.
 * @param {string} json
 */
function topLevelKeys(json) {
  /** @type {string[]} */
  const keys = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  /** @type {string | null} */
  let current = null;

  for (let i = 0; i < json.length; i += 1) {
    const ch = json[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
        inString = false;
        if (depth === 1 && json[i + 1] === ':' && current !== null) keys.push(current);
        current = null;
      } else if (current !== null) current += ch;
      continue;
    }

    if (ch === '"') { inString = true; current = ''; } else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') depth -= 1;
  }

  return keys;
}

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
          mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
        },
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
        },
      },
    },
    ...overrides,
  };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The value at `keys` inside a plain document, or undefined where a step is missing.
 * @param {unknown} doc
 * @param {...string} keys
 * @returns {unknown}
 */
const dig = (doc, ...keys) => keys.reduce((value, key) => (isRecord(value) ? value[key] : undefined), doc);

// ── Tests ─────────────────────────────────────────────────────────────────

describe('FluxAppSpecV9', () => {
  describe('construction', () => {
    it('creates from valid submission', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      assert.instanceOf(spec, FluxAppSpecV9);
      assert.instanceOf(spec, FluxAppSpecBase);
      expect(spec.version).to.equal(9);
      expect(spec.name).to.equal('my-app');
    });

    it('answers its own version class', () => {
      expect(FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN })._versionClass()).to.equal(FluxAppSpecV9);
    });

    it('applies defaults', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.placement.staticIp).to.equal(false);
      expect(spec.placement.dataCenter).to.equal(false);
      expect(spec.placement.geoAllow).to.be.null;
      expect(spec.placement.geoDeny).to.be.null;
      // network defaults to { mode: 'isolated', mesh: false }
      expect(spec.network).to.deep.equal({ mode: 'isolated', mesh: false });
      // contacts is required in v9 — minimalSpec provides it
      expect(spec.contacts).to.deep.equal({ email: ['admin@example.com'], storageRef: null });
      expect(spec.marketplace).to.be.null;
    });
  });

  describe('marketplace pointer (configId)', () => {
    const TID = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';
    const CID = 'b2c3d4e5-f6a7-8901-bcde-f01234567890';

    it('materializes configId to null when omitted', () => {
      const spec = FluxAppSpecV9.fromSubmission({
        ...minimalSpec(),
        marketplace: { templateId: TID, templateVersion: 2 },
      }, { chain: Chain.MAIN });
      expect(spec.marketplace).to.deep.equal({ templateId: TID, templateVersion: 2, configId: null });
    });

    it('preserves a tier configId', () => {
      const spec = FluxAppSpecV9.fromSubmission({
        ...minimalSpec(),
        marketplace: { templateId: TID, templateVersion: 2, configId: CID },
      }, { chain: Chain.MAIN });
      expect(spec.marketplace?.configId).to.equal(CID);
    });

    it('round-trips configId through serialize/deserialize', () => {
      const spec = FluxAppSpecV9.fromSubmission({
        ...minimalSpec(),
        marketplace: { templateId: TID, templateVersion: 2, configId: CID },
      }, { chain: Chain.MAIN });
      const back = FluxAppSpecV9.deserialize(spec.serialize(), { chain: Chain.MAIN });
      expect(back.marketplace).to.deep.equal({ templateId: TID, templateVersion: 2, configId: CID });
    });
  });

  describe('getters', () => {
    it('exposes all spec-level fields', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.owner).to.equal('1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm');
      expect(spec.instances).to.equal(3);
      expect(spec.ttl).to.equal(2592000);
      expect(spec.description).to.equal('Test app');
    });

    it('exposes components', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.components).to.have.property('web');
      expect(spec.getComponent('web')).to.have.property('name', 'web');
      expect(spec.getComponent('nonexistent')).to.be.undefined;
    });
  });

  describe('schema validation', () => {
    it('rejects missing required fields', () => {
      expect(() => FluxAppSpecV9.fromSubmission({}, { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('rejects invalid name pattern', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({ name: '-bad' }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.field === 'name')).to.be.true;
      }
    });

    it('refuses a component\'s storage that states no size', () => {
      const doc = minimalSpec();
      const web = dig(doc, 'components', 'web');
      assert(isRecord(web));
      web['persistentStorage'] = { mounts: {} };
      try {
        FluxAppSpecV9.fromSubmission(doc, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.path.includes('persistentStorage') && JSON.stringify(e).includes('sizeGb')),
          JSON.stringify(err.errors)).to.equal(true);
      }
    });

    it('gives a component submitted without storage no storage: size 0, its disk the root filesystem and swap', () => {
      const doc = minimalSpec();
      const web = dig(doc, 'components', 'web');
      assert(isRecord(web));
      delete web['persistentStorage'];
      const comp = FluxAppSpecV9.fromSubmission(doc, { chain: Chain.MAIN }).getComponent('web');
      assert.exists(comp);
      expect(comp.persistentStorage.sizeGb).to.equal(0);
      expect(comp.reservableHostDiskGb()).to.equal(2);
    });

    it('rejects ttl between 1 and 86399', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({ ttl: 100 }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.field === 'ttl')).to.be.true;
      }
    });

    it('accepts ttl of 0 (cancellation)', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ ttl: 0 }), { chain: Chain.MAIN });
      expect(spec.ttl).to.equal(0);
    });

    it('accepts valid ttl', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ ttl: 86400 }), { chain: Chain.MAIN });
      expect(spec.ttl).to.equal(86400);
    });

    it('rejects empty components', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({ components: {} }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.field === 'components')).to.be.true;
      }
    });

    it('rejects submissions that exceed the soft byte cap', () => {
      // Pad the description with a string large enough to push the total
      // blob past the 2 MB cap. Cheaper than building a full max-sized spec.
      const oversized = minimalSpec({ description: 'x'.repeat(3 * 1024 * 1024) });
      try {
        FluxAppSpecV9.fromSubmission(oversized, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors[0]?.message).to.include('exceeds maximum size');
      }
    });

    it('accepts submissions under the soft byte cap', () => {
      // Minimal spec is ~500 bytes, well under the cap.
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN })).to.not.throw();
    });

    // The aggregate cap is the one rejection in the vocabulary that no single
    // field's own limit explains. Without attribution it tells a sender they
    // are over and nothing about what to cut.
    describe('names where the weight is', () => {
      /** @typedef {{path: import('../../src/types.js').PathSegment[], bytes: number}} Weight */

      /**
       * @param {unknown} value
       * @returns {value is Weight}
       */
      const isWeight = (value) => typeof value === 'object' && value !== null
        && 'path' in value && Array.isArray(value.path)
        && 'bytes' in value && typeof value.bytes === 'number';

      /**
       * The parts of the document a DOCUMENT_TOO_LARGE entry names as carrying the weight.
       * @param {import('../../src/types.js').ErrorEntry | null | undefined} entry
       */
      const largestOf = (entry) => {
        const largest = entry?.meta?.['largest'];
        assert(Array.isArray(largest) && largest.every(isWeight), 'the entry names its largest parts');
        return largest;
      };

      /** @param {unknown} blob */
      function tooLarge(blob) {
        try {
          FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
          expect.fail('should throw');
        } catch (err) {
          assert.instanceOf(err, ValidationError);
          expect(err.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_LARGE);
          return err.errors[0];
        }
        return null;
      }

      it('attributes a top-level field that dominates', () => {
        const entry = tooLarge(minimalSpec({ description: 'x'.repeat(3 * 1024 * 1024) }));
        expect(largestOf(entry)[0]?.path).to.deep.equal(['description']);
        expect(largestOf(entry)[0]?.bytes).to.be.greaterThan(3 * 1024 * 1024);
        expect(entry?.message).to.include('description');
      });

      it('attributes into the component that carries the weight', () => {
        const blob = minimalSpec();
        blob.components.web.env = { BIG: 'x'.repeat(3 * 1024 * 1024) };
        const entry = tooLarge(blob);
        expect(largestOf(entry)[0]?.path).to.deep.equal(['components', 'web', 'env']);
        expect(entry?.message).to.include('components.web.env');
      });

      it('splits the weight across sibling components rather than naming one', () => {
        // Ten similar components divide the total ten ways. Following only the
        // single biggest child would report one of them and hide that the
        // other nine say the same thing.
        /** @type {V9Submission} */
        const blob = minimalSpec();
        const { web } = minimalSpec().components;
        for (let i = 0; i < 10; i += 1) {
          blob.components[`c${i}`] = {
            ...structuredClone(web),
            name: `c${i}`,
            ports: { http: { containerPort: 80, hostPort: 31100 + i } },
            env: { BIG: 'x'.repeat(300 * 1024) },
          };
        }
        delete blob.components['web'];
        const entry = tooLarge(blob);
        const named = largestOf(entry).map((l) => l.path.join('.'));
        expect(named).to.have.lengthOf(3);
        for (const path of named) expect(path).to.match(/^components\.c\d+\.env$/);
      });

      it('reports paths that never contain one another', () => {
        // The reported set partitions the document. A container and something
        // inside it would count the same bytes twice and read as more weight
        // than the spec actually carries.
        const blob = minimalSpec();
        blob.components.web.env = { BIG: 'x'.repeat(3 * 1024 * 1024) };
        const paths = largestOf(tooLarge(blob)).map((l) => l.path);
        for (const a of paths) {
          for (const b of paths) {
            if (a === b) continue;
            const isPrefix = a.length < b.length
              && a.every((seg, i) => seg === b[i]);
            expect(isPrefix, `${a.join('.')} contains ${b.join('.')}`).to.be.false;
          }
        }
      });
    });

    it('rejects unknown top-level properties', () => {
      try {
        // @ts-expect-error a caller in plain JavaScript can add an unknown top-level property
        FluxAppSpecV9.fromSubmission(minimalSpec({ nodes: [] }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('Unknown property'))).to.be.true;
      }
    });

    it('rejects an invalid restartPolicy value', () => {
      const components = minimalSpec().components;
      // @ts-expect-error a caller in plain JavaScript can name an unknown restart policy
      components.web.restartPolicy = 'sometimes';
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({ components }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.field.includes('restartPolicy'))).to.be.true;
      }
    });

    it('accepts every valid restartPolicy value', () => {
      /** @type {('always' | 'onFailure' | 'never')[]} */
      const values = ['always', 'onFailure', 'never'];
      for (const value of values) {
        const components = minimalSpec().components;
        components.web.restartPolicy = value;
        const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ components }), { chain: Chain.MAIN });
        expect(spec.getComponent('web')?.restartPolicy).to.equal(value);
      }
    });
  });

  describe('placement geoAllow / geoDeny', () => {
    it('accepts valid geoAllow list', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        placement: { geoAllow: [{ continent: 'EU' }] },
      }), { chain: Chain.MAIN });
      expect(spec.placement.geoAllow).to.have.lengthOf(1);
      expect(spec.placement.geoDeny).to.be.null;
    });

    it('accepts valid geoDeny list', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        placement: { geoDeny: [{ continent: 'EU', country: 'RU' }] },
      }), { chain: Chain.MAIN });
      expect(spec.placement.geoDeny).to.have.lengthOf(1);
      expect(spec.placement.geoAllow).to.be.null;
    });

    it('accepts both geoAllow and geoDeny (whitelist with exceptions)', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        placement: {
          geoAllow: [{ continent: 'NA' }],
          geoDeny: [{ continent: 'NA', country: 'US' }],
        },
      }), { chain: Chain.MAIN });
      expect(spec.placement.geoAllow).to.have.lengthOf(1);
      expect(spec.placement.geoDeny).to.have.lengthOf(1);
    });

    it('defaults both to null when placement omitted', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.placement.geoAllow).to.be.null;
      expect(spec.placement.geoDeny).to.be.null;
    });

    it('rejects region without country', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          placement: { geoAllow: [{ continent: 'EU', region: 'FR-IDF' }] },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('accepts a full ISO 3166-2 region', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        placement: { geoAllow: [{ continent: 'NA', country: 'US', region: 'US-CA' }] },
      }), { chain: Chain.MAIN });
      expect(spec.placement.geoAllow?.[0]?.region).to.equal('US-CA');
    });

    it('rejects a bare-suffix region code', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          placement: { geoAllow: [{ continent: 'NA', country: 'US', region: 'CA' }] },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('rejects a region that does not belong to its country', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          placement: {
            geoDeny: [
              { continent: 'NA', country: 'US', region: 'US-CA' },
              { continent: 'NA', country: 'US', region: 'CA-QC' },
            ],
          },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const bad = err.errors.filter((e) => e.message.includes('does not belong'));
        expect(bad).to.have.length(1);
        // A list entry is addressed by its index, or the owner cannot tell
        // which of two regions the complaint is about.
        expect(bad[0]?.path).to.deep.equal(['placement', 'geoDeny', 1, 'region']);
        expect(bad[0]?.code).to.equal(CODES.INVALID_VALUE);
        expect(bad[0]?.meta).to.deep.equal({ region: 'CA-QC', country: 'US' });
      }
    });
  });

  describe('network / mesh', () => {
    it('materializes default network when omitted from submission', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.network).to.deep.equal({ mode: 'isolated', mesh: false });
    });

    it('accepts explicit default network', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        network: { mode: 'isolated', mesh: false },
      }), { chain: Chain.MAIN });
      expect(spec.network).to.deep.equal({ mode: 'isolated', mesh: false });
    });

    it('fills missing sub-fields when partial network is provided', () => {
      // Only mode set — mesh should fill to false
      const spec1 = FluxAppSpecV9.fromSubmission(minimalSpec({
        network: { mode: 'isolated' },
      }), { chain: Chain.MAIN });
      expect(spec1.network).to.deep.equal({ mode: 'isolated', mesh: false });

      // Only mesh set — mode should fill to "isolated".
      // Feature gating is on-chain, so fromSubmission succeeds and fills
      // defaults normally.
      const spec2 = FluxAppSpecV9.fromSubmission(minimalSpec({
        network: { mesh: true },
      }), { chain: Chain.MAIN });
      expect(spec2.network).to.deep.equal({ mode: 'isolated', mesh: true });
    });

    it('rejects network.mode other than "isolated"', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          // @ts-expect-error a caller in plain JavaScript can name a network mode other than isolated
          network: { mode: 'host', mesh: false },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => /network/.test(e.field || ''))).to.be.true;
      }
    });

    it('rejects additional properties inside network', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          // @ts-expect-error a caller in plain JavaScript can add an undeclared field
          network: { mode: 'isolated', mesh: false, bogus: 42 },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('rejects network.mesh as an object', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          // @ts-expect-error a caller in plain JavaScript can pass mesh as an object
          network: { mode: 'isolated', mesh: { selfMesh: true } },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('rejects network.mesh as null', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          // @ts-expect-error a caller in plain JavaScript can pass mesh as null
          network: { mode: 'isolated', mesh: null },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('accepts network.mesh: true', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        network: { mode: 'isolated', mesh: true },
      }), { chain: Chain.MAIN });
      expect(spec.network.mesh).to.be.true;
    });

    it('accepts network.mesh: false at arbitrary instance count', () => {
      // mesh: false — no feature gate, no instance cap. instances up to
      // the schema ceiling (100) is fine.
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        instances: 100,
        network: { mode: 'isolated', mesh: false },
      }), { chain: Chain.MAIN });
      expect(spec.instances).to.equal(100);
      expect(spec.network.mesh).to.equal(false);
    });

    it('rejects instances > 20 when network.mesh is true', () => {
      // The instance cap fires when mesh is true with instances > 20.
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          instances: 21,
          network: { mode: 'isolated', mesh: true },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const capErr = err.errors.find((e) => e.code === CODES.MESH_INSTANCE_CAP_EXCEEDED);
        assert.exists(capErr);
        expect(capErr?.path).to.deep.equal(['instances']);
        expect(capErr?.value).to.equal(21);
      }
    });

    it('rejects a pinned node carrying more than one replica when network.mesh is true', () => {
      // Mesh addresses derive per (component, node); stacked replicas on one
      // node would all derive the same address.
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          instances: 2,
          network: { mode: 'isolated', mesh: true },
          assignment: { targetIps: { '203.0.113.7': ['s1', 's2'] } },
          components: {
            web: {
              ...minimalSpec().components.web,
              replicaOverrides: { s2: { ports: { http: { hostPort: 31001 } } } },
            },
          },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const meshErr = err.errors.find((e) => e.code === CODES.MESH_COLOCATED_PLACEMENT);
        assert.exists(meshErr);
        expect(meshErr?.path).to.deep.equal(['assignment', 'targetIps', '203.0.113.7']);
      }
    });

    it('rejects a stacked targetOutpoints entry the same way', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          instances: 2,
          network: { mode: 'isolated', mesh: true },
          assignment: {
            targetOutpoints: { '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08:0': ['s1', 's2'] },
          },
          components: {
            web: {
              ...minimalSpec().components.web,
              replicaOverrides: { s2: { ports: { http: { hostPort: 31001 } } } },
            },
          },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const meshErr = err.errors.find((e) => e.code === CODES.MESH_COLOCATED_PLACEMENT);
        assert.exists(meshErr);
        expect(meshErr?.path.slice(0, 2)).to.deep.equal(['assignment', 'targetOutpoints']);
      }
    });

    it('accepts two mesh components whose names would share an address slot', () => {
      // c8682 and c54529 hash to the same 32-bit slot under the app name
      // my-app — a pair found by brute force. A component's address comes from
      // its key, never its name, so the names are free.
      const base = minimalSpec().components.web;
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        network: { mode: 'isolated', mesh: true },
        components: {
          c8682: { ...base, name: 'c8682' },
          c54529: {
            ...base,
            name: 'c54529',
            ports: { http: { containerPort: 80, hostPort: 31001 } },
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
          },
        },
      }), { chain: Chain.MAIN });
      expect(meshComponentSlot(spec.name, 'c8682')).to.equal(meshComponentSlot(spec.name, 'c54529'));
      expect(spec.componentNames()).to.have.members(['c8682', 'c54529']);
    });

    it('accepts pinned placement with one replica per node when network.mesh is true', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        instances: 2,
        network: { mode: 'isolated', mesh: true },
        assignment: { targetIps: { '203.0.113.7': ['s1'], '203.0.113.8': ['s2'] } },
      }), { chain: Chain.MAIN });
      expect(spec.network.mesh).to.equal(true);
      expect(spec.instances).to.equal(2);
    });

    it('leaves co-located pinned placement alone when mesh is false', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        instances: 2,
        network: { mode: 'isolated', mesh: false },
        assignment: { targetIps: { '203.0.113.7': ['s1', 's2'] } },
        components: {
          web: {
            ...minimalSpec().components.web,
            replicaOverrides: { s2: { ports: { http: { hostPort: 31001 } } } },
          },
        },
      }), { chain: Chain.MAIN });
      expect(spec.instances).to.equal(2);
    });

    it('round-trips default network through canonical form', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      const canonical = spec.toCanonical();
      expect(canonical.network).to.deep.equal({ mode: 'isolated', mesh: false });
      // Re-ingest via deserialize (exercises the canonical path)
      const spec2 = FluxAppSpecV9.deserialize(canonical, { chain: Chain.MAIN });
      expect(spec2.network).to.deep.equal({ mode: 'isolated', mesh: false });
    });

    it('omits network from serialize() when at defaults', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      const wire = spec.serialize();
      expect(wire).to.not.have.property('network');
    });
  });

  describe('meshPorts — mesh-advertised internal named ports', () => {
    const meshSpec = (componentExtra = {}, specExtra = {}) => minimalSpec({
      network: { mode: 'isolated', mesh: true },
      components: {
        web: { ...minimalSpec().components.web, ...componentExtra },
      },
      ...specExtra,
    });

    it('accepts named mesh ports under mesh and fills the tcp protocol default', () => {
      const spec = FluxAppSpecV9.fromSubmission(meshSpec({
        meshPorts: {
          'etcd-server': { containerPort: 2380 },
          'etcd-client': { containerPort: 2379, protocol: 'tcp' },
        },
      }), { chain: Chain.MAIN });
      expect(spec.components['web']?.toCanonical().meshPorts).to.deep.equal({
        'etcd-server': { containerPort: 2380, protocol: 'tcp' },
        'etcd-client': { containerPort: 2379, protocol: 'tcp' },
      });
    });

    it('defaults to an empty map and omits it from serialize()', () => {
      const spec = FluxAppSpecV9.fromSubmission(meshSpec(), { chain: Chain.MAIN });
      expect(spec.components['web']?.toCanonical().meshPorts).to.deep.equal({});
      expect(spec.serialize().components['web']).to.not.have.property('meshPorts');
      // Canonical always carries the field
      expect(spec.toCanonical().components['web']?.meshPorts).to.deep.equal({});
    });

    it('serializes sparsely (default protocol stripped) and round-trips through canonical', () => {
      const spec = FluxAppSpecV9.fromSubmission(meshSpec({
        meshPorts: {
          gossip: { containerPort: 7946, protocol: 'udp' },
          raft: { containerPort: 8300 },
        },
      }), { chain: Chain.MAIN });
      const wire = spec.serialize();
      expect(wire.components['web']?.meshPorts).to.deep.equal({
        gossip: { containerPort: 7946, protocol: 'udp' },
        raft: { containerPort: 8300 },
      });
      const spec2 = FluxAppSpecV9.deserialize(spec.toCanonical(), { chain: Chain.MAIN });
      expect(spec2.components['web']?.meshPorts).to.deep.equal(spec.components['web']?.meshPorts);
    });

    it('rejects meshPorts when network.mesh is false', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          network: { mode: 'isolated', mesh: false },
          components: {
            web: {
              ...minimalSpec().components.web,
              meshPorts: { 'etcd-server': { containerPort: 2380 } },
            },
          },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const gateErr = err.errors.find((e) => e.code === CODES.MESH_PORTS_REQUIRE_MESH);
        assert.exists(gateErr);
        expect(gateErr?.path).to.deep.equal(['components', 'web', 'meshPorts']);
      }
    });

    it('rejects meshPorts when network is omitted entirely (defaults to mesh: false)', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          components: {
            web: {
              ...minimalSpec().components.web,
              meshPorts: { 'etcd-server': { containerPort: 2380 } },
            },
          },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.code === CODES.MESH_PORTS_REQUIRE_MESH)).to.be.true;
      }
    });

    it('rejects a name declared in both ports and meshPorts', () => {
      try {
        FluxAppSpecV9.fromSubmission(meshSpec({
          meshPorts: { http: { containerPort: 8080 } },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const collisionErr = err.errors.find((e) => e.code === CODES.MESH_PORT_NAME_COLLISION);
        assert.exists(collisionErr);
        expect(collisionErr?.path).to.deep.equal(['components', 'web', 'meshPorts', 'http']);
      }
    });

    it('rejects names that are not IANA-style service labels', () => {
      // Underscores, uppercase, leading/trailing hyphens and overlength names
      // all fail the SRV-label shape. Underscore is the notable difference
      // from ports keys, where it is allowed.
      for (const bad of ['etcd_server', 'Etcd', '-etcd', 'etcd-', 'a-name-longer-than-15']) {
        try {
          FluxAppSpecV9.fromSubmission(meshSpec({
            meshPorts: { [bad]: { containerPort: 2380 } },
          }), { chain: Chain.MAIN });
          expect.fail(`should throw for "${bad}"`);
        } catch (err) {
          assert.instanceOf(err, ValidationError);
          expect(err.errors.length, bad).to.be.greaterThan(0);
        }
      }
    });

    it('rejects a hostPort inside a mesh port entry', () => {
      // Mesh ports are private to the overlay by definition — a hostPort is
      // exactly what they exist to not have.
      try {
        FluxAppSpecV9.fromSubmission(meshSpec({
          meshPorts: { 'etcd-server': { containerPort: 2380, hostPort: 32380 } },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('rejects a mesh port with no containerPort', () => {
      try {
        FluxAppSpecV9.fromSubmission(meshSpec({
          meshPorts: { 'etcd-server': { protocol: 'tcp' } },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('rejects a protocol outside tcp/udp', () => {
      try {
        FluxAppSpecV9.fromSubmission(meshSpec({
          meshPorts: { 'etcd-server': { containerPort: 2380, protocol: 'sctp' } },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });

    it('rejects more than 5 mesh ports per component', () => {
      const many = Object.fromEntries(
        Array.from({ length: 6 }, (_, i) => [`svc-${i}`, { containerPort: 9000 + i }]),
      );
      try {
        FluxAppSpecV9.fromSubmission(meshSpec({ meshPorts: many }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.length).to.be.greaterThan(0);
      }
    });
  });

  describe('dependencies — inter-app dependency edges', () => {
    it('defaults to null when omitted', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.dependencies).to.equal(null);
      expect(spec.toCanonical().dependencies).to.equal(null);
    });

    it('fills edge defaults — requires-strength, unordered, no network', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { onRemove: 'detach' } },
      }), { chain: Chain.MAIN });
      expect(spec.getDependency('helper')).to.deep.equal({
        strength: 'requires', after: false, condition: 'started', network: false, onRemove: 'detach',
      });
    });

    it('derives the forced onRemove on a wants edge', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { strength: 'wants' } },
      }), { chain: Chain.MAIN });
      expect(spec.getDependency('helper')).to.deep.equal({
        strength: 'wants', after: false, condition: 'started', network: false, onRemove: 'detach',
      });
    });

    it('derives after: true and onRemove: cascade on a boundTo edge', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { strength: 'boundTo' } },
      }), { chain: Chain.MAIN });
      expect(spec.getDependency('helper')).to.deep.equal({
        strength: 'boundTo', after: true, condition: 'started', network: false, onRemove: 'cascade',
      });
    });

    it('rejects a requires-strength edge without an explicit onRemove', () => {
      // Both cascade and detach are legal on the middle rung, so the author
      // must choose — including when strength is absent and defaults to
      // requires (the defaulted-field trap the rule is written around).
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: {} },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { strength: 'requires' } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('rejects the nonsense strength×onRemove pairings', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        // @ts-expect-error a caller in plain JavaScript can pair wants with cascade
        dependencies: { helper: { strength: 'wants', onRemove: 'cascade' } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        // @ts-expect-error a caller in plain JavaScript can pair boundTo with detach
        dependencies: { helper: { strength: 'boundTo', onRemove: 'detach' } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('rejects a boundTo edge that opts out of ordering', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        // @ts-expect-error a caller in plain JavaScript can tell a boundTo edge not to wait
        dependencies: { helper: { strength: 'boundTo', after: false } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('rejects condition: healthy when the start gate is off', () => {
      // condition is read only by the gate; a readiness signal on a
      // switched-off gate would be a second spelling of the same behavior.
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { condition: 'healthy', onRemove: 'detach' } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { after: false, condition: 'healthy', onRemove: 'detach' } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('accepts condition: healthy on an ordered edge', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { db: { after: true, condition: 'healthy', onRemove: 'cascade' } },
      }), { chain: Chain.MAIN });
      expect(spec.getDependency('db')?.condition).to.equal('healthy');
    });

    it('round-trips edges through canonical and the wire form', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: {
          collector: { strength: 'wants', network: true },
          db: { after: true, condition: 'healthy', onRemove: 'cascade' },
          cache: { strength: 'boundTo', condition: 'healthy' },
        },
      }), { chain: Chain.MAIN });
      expect(spec.toCanonical().dependencies).to.deep.equal({
        collector: {
          strength: 'wants', after: false, condition: 'started', network: true, onRemove: 'detach',
        },
        db: {
          strength: 'requires', after: true, condition: 'healthy', network: false, onRemove: 'cascade',
        },
        cache: {
          strength: 'boundTo', after: true, condition: 'healthy', network: false, onRemove: 'cascade',
        },
      });
      // serialize is the inverse of withDefaults: forced/default fields drop,
      // a boundTo edge's after among them.
      expect(spec.serialize().dependencies).to.deep.equal({
        collector: { strength: 'wants', network: true },
        db: { after: true, condition: 'healthy', onRemove: 'cascade' },
        cache: { strength: 'boundTo', condition: 'healthy' },
      });
      // A node reads the wire form.
      const spec2 = FluxAppSpecV9.deserialize(spec.serialize(), { chain: Chain.MAIN });
      expect(spec2.toCanonical().dependencies).to.deep.equal(spec.toCanonical().dependencies);
    });

    it('omits dependencies from serialize() when null', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.serialize()).to.not.have.property('dependencies');
    });

    it('rejects an invalid app name as an edge key (schema pattern)', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { Bad_Name: { onRemove: 'detach' } },
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('rejects an empty dependencies object — null is the one spelling for none', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: {},
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('rejects a self-reference', () => {
      try {
        FluxAppSpecV9.fromSubmission(minimalSpec({
          dependencies: { 'my-app': { onRemove: 'detach' } },
        }), { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) =>
          e.code === CODES.SELF_REFERENCE
          && e.field === 'dependencies["my-app"]'
          && /itself/.test(e.message),
        )).to.be.true;
      }
    });

    it('rejects more than the maximum edges', () => {
      // The cap is stated in the schema, so an implementation reading only the
      // published contract enforces it too. That means the schema rejects
      // first and the class-side check below never fires on this path — the
      // next test proves that backstop is still live.
      const six = Object.fromEntries(
        ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((n) => {
          /** @type {import('../../src/v9Types.js').DependencyEdgeWire} */
          const edge = { onRemove: 'detach' };
          return [n, edge];
        }),
      );
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: six,
      }), { chain: Chain.MAIN })).to.throw(ValidationError);
    });

    it('keeps the class-side cap as a backstop for specs built without the schema', () => {
      // validateSemantics is reachable on an instance the schema never gated,
      // so the check must survive the limit living in the schema.
      const fields = structuredClone(FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN }).toCanonical());
      fields.dependencies = Object.fromEntries(
        ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((n) => [n, {
          strength: 'requires', after: false, condition: 'started', network: false, onRemove: 'detach',
        }]),
      );

      // Constructed directly, so no schema ran — exactly the case the
      // class-side check exists for.
      const errors = new FluxAppSpecV9(fields, Chain.MAIN).validateSemantics();
      expect(errors.some((e) => e.code === CODES.DEPENDENCIES_CAP_EXCEEDED)).to.be.true;
    });

    it('linkedAppNames() is the network: true edge targets, as a fresh array', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: {
          'other-app': { network: true, onRemove: 'detach' },
          'shared-db': { network: true, onRemove: 'cascade' },
          watcher: { strength: 'wants' },
        },
      }), { chain: Chain.MAIN });
      const names = spec.linkedAppNames();
      expect(names).to.deep.equal(['other-app', 'shared-db']);
      names.push('mutated');
      expect(spec.linkedAppNames()).to.deep.equal(['other-app', 'shared-db']);
    });

    it('linkedAppNames() is empty when no edge shares a network', () => {
      expect(FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN }).linkedAppNames()).to.deep.equal([]);
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({
        dependencies: { helper: { onRemove: 'cascade' } },
      }), { chain: Chain.MAIN });
      expect(spec.linkedAppNames()).to.deep.equal([]);
    });
  });

  describe('content and grants: what the spec stands on', () => {
    const HASH = `sha256:${'c'.repeat(64)}`;
    const RECORD = `sha256:${'d'.repeat(64)}`;
    /** @type {Record<string, import('../../src/v9Types.js').MountWire>} */
    const SLOT_MOUNT = {
      '/etc/app.conf': {
        source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' },
      },
    };
    /** @param {Partial<Omit<V9Submission, 'components'>>} [overrides] */
    function slotSpec(overrides = {}) {
      const spec = minimalSpec(overrides);
      spec.components.web.persistentStorage.sizeGb = 1;
      spec.components.web.persistentStorage.mounts = SLOT_MOUNT;
      return spec;
    }
    /**
     * @param {() => unknown} fn
     * @param {string} field
     */
    const errorsAt = (fn, field) => {
      try {
        fn();
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        return err.errors.filter((e) => e.path[0] === field);
      }
      return [];
    };

    it('defaults both to null, present in the canonical form and absent from the wire form', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.content).to.equal(null);
      expect(spec.grants).to.equal(null);
      expect(spec.toCanonical()).to.include({ content: null, grants: null });
      expect(spec.serialize()).to.not.have.any.keys('content', 'grants');
    });

    it('carries content through the canonical and wire forms on a sealed spec with a slot', () => {
      const spec = FluxAppSpecV9.fromSubmission(slotSpec({ content: { manifest: HASH } }), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
      expect(spec.content).to.deep.equal({ manifest: HASH });
      expect(spec.toCanonical().content).to.deep.equal({ manifest: HASH });
      const again = FluxAppSpecV9.deserialize(spec.serialize(), { chain: Chain.MAIN });
      expect(again.content).to.deep.equal({ manifest: HASH });
    });

    it('carries grants in the clear, by role, and refuses an empty block', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ grants: { master: RECORD, founder: HASH } }), { chain: Chain.MAIN });
      expect(spec.grants).to.deep.equal({ master: RECORD, founder: HASH });
      expect(FluxAppSpecV9.deserialize(spec.serialize(), { chain: Chain.MAIN }).grants).to.deep.equal({ master: RECORD, founder: HASH });
      expect(FluxAppSpecV9.fromSubmission(minimalSpec({ grants: { founder: HASH } }), { chain: Chain.MAIN }).grants).to.deep.equal({ founder: HASH });
      expect(errorsAt(() => FluxAppSpecV9.fromSubmission(minimalSpec({ grants: {} }), { chain: Chain.MAIN }), 'grants')).to.not.be.empty;
    });

    it('refuses a hash that is not sha256 and 64 hex characters, in either block', () => {
      for (const bad of ['sha256:abc', `sha256:${'C'.repeat(64)}`, `md5:${'c'.repeat(64)}`, 'c'.repeat(64)]) {
        expect(errorsAt(() => FluxAppSpecV9.fromPrivateSubmission(slotSpec({ content: { manifest: bad } }), { chain: Chain.MAIN }), 'content'), bad).to.not.be.empty;
        expect(errorsAt(() => FluxAppSpecV9.fromSubmission(minimalSpec({ grants: { master: bad } }), { chain: Chain.MAIN }), 'grants'), bad).to.not.be.empty;
      }
      // @ts-expect-error a caller in plain JavaScript can name a role that does not exist
      expect(errorsAt(() => FluxAppSpecV9.fromSubmission(minimalSpec({ grants: { admin: RECORD } }), { chain: Chain.MAIN }), 'grants')).to.not.be.empty;
      // @ts-expect-error a caller in plain JavaScript can add an undeclared field
      expect(errorsAt(() => FluxAppSpecV9.fromPrivateSubmission(slotSpec({ content: { manifest: HASH, version: 2 } }), { chain: Chain.MAIN }), 'content')).to.not.be.empty;
    });

    it('refuses content on a spec that declares no content slot', () => {
      const errors = errorsAt(() => FluxAppSpecV9.fromPrivateSubmission(minimalSpec({ content: { manifest: HASH } }), { chain: Chain.MAIN }), 'content');
      expect(errors).to.have.length(1);
      expect(errors[0]?.code).to.equal(CODES.UNKNOWN_REFERENCE);
      expect(errors[0]?.message).to.match(/no component declares a content slot/);
      // the same spec with a slot is taken: the slot is what the rule reads
      expect(FluxAppSpecV9.fromPrivateSubmission(slotSpec({ content: { manifest: HASH } }), { chain: Chain.MAIN }).content).to.deep.equal({ manifest: HASH });
    });

    it('refuses content on a cleartext registration and takes it on a sealed one', () => {
      const errors = errorsAt(() => FluxAppSpecV9.fromSubmission(slotSpec({ content: { manifest: HASH } }), { chain: Chain.MAIN }), 'content');
      expect(errors).to.have.length(1);
      expect(errors[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
      expect(errors[0]?.meta).to.include({ feature: 'content', reason: 'mechanism', kind: 'content' });
      expect(FluxAppSpecV9.fromPrivateSubmission(slotSpec({ content: { manifest: HASH } }), { chain: Chain.MAIN }).content).to.deep.equal({ manifest: HASH });
      // grants hold hashes of records gossiped in the clear: no envelope needed
      expect(FluxAppSpecV9.fromSubmission(minimalSpec({ grants: { master: RECORD } }), { chain: Chain.MAIN }).grants).to.deep.equal({ master: RECORD });
    });

    it('clearContentErrors reports the block and the slot on a document read in the clear, and nothing for a spec without content', () => {
      const spec = FluxAppSpecV9.deserialize(
        FluxAppSpecV9.fromSubmission(slotSpec({ content: { manifest: HASH } }), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION }).serialize(), { chain: Chain.MAIN },
      );
      const errors = spec.clearContentErrors();
      expect(errors.map((e) => e.path.join('.'))).to.have.members([
        'content',
        'components.web.persistentStorage.mounts./etc/app.conf.contentSlot',
      ]);
      expect(errors.every((e) => e.code === CODES.ENCRYPTION_REQUIRED)).to.equal(true);
      expect(FluxAppSpecV9.fromSubmission(minimalSpec({ grants: { master: RECORD } }), { chain: Chain.MAIN }).clearContentErrors()).to.deep.equal([]);
    });
  });

  describe('referral', () => {
    it('defaults to null when omitted from submission', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.referral).to.be.null;
    });

    it('accepts a valid referral code', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'dave10' }), { chain: Chain.MAIN });
      expect(spec.referral).to.equal('dave10');
    });

    it('carries referral through the canonical form', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'promo2026' }), { chain: Chain.MAIN });
      const canonical = spec.toCanonical();
      expect(canonical.referral).to.equal('promo2026');
      // null referral is still present in canonical (every field present)
      const bare = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(bare.toCanonical()).to.have.property('referral', null);
    });

    it('round-trips through deserialize', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'abcd' }), { chain: Chain.MAIN });
      const spec2 = FluxAppSpecV9.deserialize(spec.toCanonical(), { chain: Chain.MAIN });
      expect(spec2.referral).to.equal('abcd');
    });

    it('omits referral from serialize() when at default (null)', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.serialize()).to.not.have.property('referral');
    });

    it('emits referral in serialize() when set', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'dave10' }), { chain: Chain.MAIN });
      expect(spec.serialize()).to.have.property('referral', 'dave10');
    });

    it('rejects a referral code that is too short', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'ab' }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });

    it('rejects a referral code that is too long', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'a'.repeat(21) }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });

    it('rejects a referral code with disallowed characters', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'dave-10' }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });

    it('rejects an uppercase referral code (wire format is lowercase-only)', () => {
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ referral: 'DAVE10' }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });
  });

  describe('activation lifecycle (dependencyOnly successor)', () => {
    const collector = { standalone: false, stopWhenUnneeded: true };

    it('materializes both dials when omitted from submission', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.activation).to.deep.equal({ standalone: true, stopWhenUnneeded: false });
    });

    it('accepts a collector activation object', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { ...collector } }), { chain: Chain.MAIN });
      expect(spec.activation).to.deep.equal(collector);
    });

    it('accepts the standalone-but-reapable combination', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { standalone: true, stopWhenUnneeded: true } }), { chain: Chain.MAIN });
      expect(spec.activation).to.deep.equal({ standalone: true, stopWhenUnneeded: true });
    });

    it('carries activation through the canonical form, defaulted or stated', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { ...collector } }), { chain: Chain.MAIN });
      expect(spec.toCanonical().activation).to.deep.equal(collector);
      // A spec that says nothing still carries the object: canonical is what
      // gets hashed, so the default needs exactly one spelling.
      const bare = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(bare.toCanonical().activation).to.deep.equal({ standalone: true, stopWhenUnneeded: false });
    });

    it('round-trips through deserialize', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { ...collector } }), { chain: Chain.MAIN });
      const spec2 = FluxAppSpecV9.deserialize(spec.toCanonical(), { chain: Chain.MAIN });
      expect(spec2.activation).to.deep.equal(collector);
    });

    it('omits activation from serialize() when at default (null)', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.serialize()).to.not.have.property('activation');
    });

    it('emits activation in serialize() when set', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { ...collector } }), { chain: Chain.MAIN });
      expect(spec.serialize()).to.have.property('activation').that.deep.equals(collector);
    });

    // The dials are independent, so stating one keeps the default for the other
    // — the same fill-per-sub-field rule `network` uses.
    it('fills the unstated dial, so one may be set alone', () => {
      const reapable = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { stopWhenUnneeded: true } }), { chain: Chain.MAIN });
      expect(reapable.activation).to.deep.equal({ standalone: true, stopWhenUnneeded: true });

      const follower = FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { standalone: false } }), { chain: Chain.MAIN });
      expect(follower.activation).to.deep.equal({ standalone: false, stopWhenUnneeded: false });
    });

    it('rejects an explicit null — the default has one spelling, and it is the object', () => {
      // @ts-expect-error a caller in plain JavaScript can pass activation as null
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ activation: null }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });

    it('rejects a non-boolean dial', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a dial that is not a boolean
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { standalone: 'no', stopWhenUnneeded: true } }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });

    it('rejects an unknown property in activation', () => {
      // @ts-expect-error a caller in plain JavaScript can add an undeclared field
      expect(() => FluxAppSpecV9.fromSubmission(minimalSpec({ activation: { standalone: false, stopWhenUnneeded: true, extra: 1 } }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });
  });

  describe('structural validation — component name mismatch', () => {
    it('rejects name not matching key', () => {
      const spec = minimalSpec();
      spec.components.web.name = 'wrong';
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) =>
          e.field === 'components.web.name' && e.message.includes('Must match'),
        )).to.be.true;
      }
    });
  });

  describe('structural validation — loadBalancing keys match ports', () => {
    it('rejects loadBalancing key without matching port', () => {
      const spec = minimalSpec();
      spec.components.web.loadBalancing = {
        grpc: { provider: 'haproxy', mode: 'tcp' },
      };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) =>
          e.field === 'components.web.loadBalancing.grpc' && e.message.includes('does not match'),
        )).to.be.true;
      }
    });
  });

  describe('structural validation — hostPort uniqueness', () => {
    it('rejects duplicate hostPort across components', () => {
      const spec = minimalSpec();
      spec.components['db'] = {
        name: 'db',
        description: 'Database',
        image: 'postgres:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
        },
        ports: {
          pg: { containerPort: 5432, hostPort: 31000 },
        },
      };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('Duplicate hostPort'))).to.be.true;
      }
    });
  });

  describe('structural validation — dependsOn', () => {
    it('rejects self-dependency', () => {
      const spec = minimalSpec();
      spec.components.web.dependsOn = { web: { condition: 'started' } };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('cannot depend on itself'))).to.be.true;
      }
    });

    it('rejects reference to nonexistent component', () => {
      const spec = minimalSpec();
      spec.components.web.dependsOn = { ghost: { condition: 'started' } };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('does not exist'))).to.be.true;
      }
    });

    it('detects circular dependency', () => {
      const spec = minimalSpec();
      spec.components['db'] = {
        name: 'db',
        description: 'Database',
        image: 'postgres:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
        },
        dependsOn: { web: { condition: 'started' } },
      };
      spec.components.web.dependsOn = { db: { condition: 'healthy' } };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('Circular dependency'))).to.be.true;
      }
    });

    const dbComp = (extra = {}) => ({
      name: 'db',
      description: 'Database',
      image: 'postgres:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      persistentStorage: {
        sizeGb: 10,
        mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
      },
      ports: { pg: { containerPort: 5432, hostPort: 31001 } },
      ...extra,
    });

    it('rejects condition healthy when the target has no livenessProbe', () => {
      const spec = minimalSpec();
      spec.components['db'] = dbComp();
      spec.components.web.dependsOn = { db: { condition: 'healthy' } };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('requires component "db" to have a livenessProbe'))).to.be.true;
      }
    });

    it('accepts condition healthy when the target has a livenessProbe', () => {
      const spec = minimalSpec();
      spec.components['db'] = dbComp({ livenessProbe: { cmd: ['pg_isready'] } });
      spec.components.web.dependsOn = { db: { condition: 'healthy' } };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });

    // The dependent starts only where the target runs, so depending on an active-standby
    // component places it on the elected node and nowhere else. That is a co-location
    // request, not a deadlock — and it is the only way to say "run beside the active
    // database", which same-node addressing then makes correct.
    it('accepts an active-standby component as a dependsOn target', () => {
      const spec = minimalSpec();
      spec.components['db'] = dbComp({
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
          sync: { mode: 'activeStandby', exclude: [] },
        },
      });
      spec.components.web.dependsOn = { db: { condition: 'started' } };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });

    it('still requires a livenessProbe when depending on an active-standby target as healthy', () => {
      const spec = minimalSpec();
      spec.components['db'] = dbComp({
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
          sync: { mode: 'activeStandby', exclude: [] },
        },
      });
      spec.components.web.dependsOn = { db: { condition: 'healthy' } };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('requires component "db" to have a livenessProbe'))).to.be.true;
      }
    });

    it('rejects condition completed when the target restartPolicy is always', () => {
      const spec = minimalSpec();
      spec.components['db'] = dbComp({ restartPolicy: 'always' });
      spec.components.web.dependsOn = { db: { condition: 'completed' } };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('Condition "completed" requires component "db" to have restartPolicy'))).to.be.true;
      }
    });

    it('accepts condition completed when the target is a run-once (never) container', () => {
      const spec = minimalSpec();
      spec.components['db'] = dbComp({ restartPolicy: 'never' });
      spec.components.web.dependsOn = { db: { condition: 'completed' } };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });
  });

  describe('stateless components (persistentStorage sizeGb 0)', () => {
    // A component that keeps nothing across a restart — a metrics agent, an
    // OTLP collector — should not have to reserve a persistent volume it never
    // writes to. Omitting persistentStorage IS the stateless declaration.
    it('accepts a component with no persistentStorage and materializes it stateless', () => {
      const blob = minimalSpec();
      /** @type {AppComponentV9Wire} */
      const web = blob.components.web;
      delete web.persistentStorage;
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      const ps = spec.components['web']?.persistentStorage;
      expect(ps?.sizeGb).to.equal(0);
      expect(ps?.mounts).to.deep.equal({});
      expect(ps?.crossComponentMounts).to.deep.equal({});
      expect(ps?.sync).to.equal(null);
    });

    it('accepts an explicit sizeGb 0', () => {
      const blob = minimalSpec();
      blob.components.web.persistentStorage = { sizeGb: 0 };
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      expect(spec.components['web']?.persistentStorage.sizeGb).to.equal(0);
    });

    it('defaults mounts to {} when omitted, like every other empty-map field', () => {
      const blob = minimalSpec();
      blob.components.web.persistentStorage = { sizeGb: 5 };
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      expect(spec.components['web']?.persistentStorage.mounts).to.deep.equal({});
      expect(spec.components['web']?.persistentStorage.sizeGb).to.equal(5);
    });

    it('canonical still carries every persistentStorage field for a stateless component', () => {
      const blob = minimalSpec();
      /** @type {AppComponentV9Wire} */
      const web = blob.components.web;
      delete web.persistentStorage;
      const canonical = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN }).toCanonical();
      expect(canonical.components['web']?.persistentStorage).to.have.all.keys(
        'sizeGb', 'mounts', 'crossComponentMounts', 'sync',
      );
    });

    it('a stateless component still pays for its image via rootFsGb', () => {
      // rootFsGb is independent of persistentStorage: the image and writable
      // layer are billed whether or not a persistent volume exists.
      const blob = minimalSpec();
      /** @type {AppComponentV9Wire} */
      const web = blob.components.web;
      delete web.persistentStorage;
      const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      expect(spec.components['web']?.rootFsGb).to.equal(2);
    });
  });

  describe('structural validation — crossComponentMounts', () => {
    it('rejects reference to nonexistent source component', () => {
      const spec = minimalSpec();
      spec.components.web.persistentStorage.crossComponentMounts = {
        '/data': { sourceComponent: 'ghost', source: 'data', destination: '/data' },
      };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('does not exist'))).to.be.true;
      }
    });

    it('rejects self-mount', () => {
      const spec = minimalSpec();
      spec.components.web.persistentStorage.crossComponentMounts = {
        '/self': { sourceComponent: 'web', source: 'html', destination: '/self' },
      };
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) => e.message.includes('Cannot mount from own'))).to.be.true;
      }
    });
  });

  describe('content slots and mount permissions', () => {
    // These features only work on the encrypted path, so every build in this
    // block is a private spec, through the private door. Without it the
    // encryption-forcing rules read the spec as cleartext and refuse it, which
    // is the point of those rules.
    /** @param {import('../../src/spec/types.js').SpecBlob} blob */
    const sealed = (blob) => FluxAppSpecV9.fromPrivateSubmission(blob, { chain: Chain.MAIN });
    // A plain spec, read as a document that already exists, for the tests of its own wire form.
    /** @param {unknown} blob */
    const read = (blob) => FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
    /**
     * @param {Omit<Extract<import('../../src/v9Types.js').MountWire, {atomic?: false}>, 'source' | 'destination'>} extra
     * @returns {import('../../src/v9Types.js').MountWire}
     */
    function fileMount(extra) {
      return { source: 'app.conf', destination: '/etc/app.conf', type: 'file', ...extra };
    }
    /** @param {import('../../src/v9Types.js').MountWire} mount */
    function specWithMount(mount) {
      const spec = minimalSpec();
      spec.components.web.persistentStorage.mounts = { [mount.destination]: mount };
      return spec;
    }

    it('accepts a contentSlot file mount with a signal reaction', () => {
      const spec = sealed(specWithMount(
        fileMount({ contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' } })));
      const m = spec.getComponent('web')?.persistentStorage.getMountByDestination('/etc/app.conf');
      expect(m?.contentSlot).to.equal('app-config');
      expect(m?.onUpdate).to.deep.equal({ action: 'signal', signal: 'SIGHUP' });
      expect(m?.atomic).to.be.false;
    });

    it('accepts a self-watching atomic slot under /io.runonflux/', () => {
      const spec = sealed(specWithMount(
        { source: 'app.conf', destination: '/io.runonflux/app.conf', type: 'file',
          contentSlot: 'app-config', onUpdate: null, atomic: true }));
      const m = spec.getComponent('web')?.persistentStorage.getMountByDestination('/io.runonflux/app.conf');
      expect(m?.atomic).to.be.true;
      expect(m?.onUpdate).to.be.null;
    });

    it('accepts an atomic slot under an /io.runonflux/tls-lookalike sibling (segment-boundary safe)', () => {
      // The platform reservation is exactly /io.runonflux/tls/ — a sibling like
      // /io.runonflux/tlsdata is NOT under it and stays an ordinary owner slot.
      const spec = sealed(specWithMount(
        { source: 'app.conf', destination: '/io.runonflux/tlsdata/app.conf', type: 'file',
          contentSlot: 'app-config', onUpdate: null, atomic: true }));
      const m = spec.getComponent('web')?.persistentStorage.getMountByDestination('/io.runonflux/tlsdata/app.conf');
      expect(m?.atomic).to.be.true;
    });

    it('accepts uid/gid/mode on a mount', () => {
      const spec = sealed(specWithMount(
        fileMount({ contentSlot: 'app-config', onUpdate: { action: 'restart' }, uid: 1000, gid: 1000, mode: '0444' })));
      const m = spec.getComponent('web')?.persistentStorage.getMountByDestination('/etc/app.conf');
      expect(m?.uid).to.equal(1000);
      expect(m?.gid).to.equal(1000);
      expect(m?.mode).to.equal('0444');
    });

    it('fills slot/permission fields to their defaults in canonical form', () => {
      const spec = sealed(specWithMount(
        { source: 'data', destination: '/data', type: 'directory' }));
      const m = dig(spec.toCanonical(), 'components', 'web', 'persistentStorage', 'mounts', '/data');
      expect(m).to.include({ contentSlot: null, onUpdate: null, atomic: false, readOnly: false, uid: null, gid: null, mode: null });
    });

    it('omits slot/permission fields from serialize() when at defaults', () => {
      const spec = read(specWithMount(
        { source: 'data', destination: '/data', type: 'directory' }));
      const m = spec.serialize().components['web']?.persistentStorage?.mounts?.['/data'];
      for (const k of ['contentSlot', 'onUpdate', 'atomic', 'readOnly', 'uid', 'gid', 'mode']) {
        expect(m).to.not.have.property(k);
      }
    });

    it('emits non-default slot/permission fields in serialize()', () => {
      const spec = read(specWithMount(
        fileMount({ contentSlot: 'app-config', onUpdate: { action: 'restart' }, atomic: false, uid: 1000, mode: '0400' })));
      const m = spec.serialize().components['web']?.persistentStorage?.mounts?.['/etc/app.conf'];
      expect(m?.contentSlot).to.equal('app-config');
      expect(m?.onUpdate).to.deep.equal({ action: 'restart' });
      expect(m?.uid).to.equal(1000);
      expect(m?.mode).to.equal('0400');
      expect(m).to.not.have.property('atomic'); // false is the default → omitted
      expect(m).to.not.have.property('gid');
    });

    it('round-trips slot/permission fields through deserialize', () => {
      const original = sealed(specWithMount(
        fileMount({ contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGUSR1' }, uid: 1000, gid: 2000, mode: '0640' })));
      const round = FluxAppSpecV9.deserialize(original.toCanonical(), { chain: Chain.MAIN });
      const m = round.getComponent('web')?.persistentStorage.getMountByDestination('/etc/app.conf');
      expect(m).to.include({ contentSlot: 'app-config', uid: 1000, gid: 2000, mode: '0640' });
      expect(m?.onUpdate).to.deep.equal({ action: 'signal', signal: 'SIGUSR1' });
    });

    it('accepts readOnly, emits it sparse only when true, and round-trips it', () => {
      const spec = read(specWithMount(
        fileMount({ contentSlot: 'app-config', onUpdate: { action: 'restart' }, readOnly: true })));
      const m = spec.getComponent('web')?.persistentStorage.getMountByDestination('/etc/app.conf');
      expect(m?.readOnly).to.equal(true);
      expect(spec.serialize().components['web']?.persistentStorage?.mounts?.['/etc/app.conf']?.readOnly).to.equal(true);
      const round = FluxAppSpecV9.deserialize(spec.toCanonical(), { chain: Chain.MAIN });
      expect(round.getComponent('web')?.persistentStorage.getMountByDestination('/etc/app.conf')?.readOnly).to.equal(true);
    });

    it('accepts a cross-mounted (shared) source when its uid/gid/mode are unset', () => {
      const spec = minimalSpec();
      spec.components['api'] = {
        name: 'api', description: 'API', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/local': { source: 'local', destination: '/local' } },
          crossComponentMounts: { '/shared': { sourceComponent: 'web', source: 'html', destination: '/shared' } },
        },
      };
      // web's 'html' mount is now shared but declares no uid/gid/mode → accepted.
      expect(() => sealed(spec)).to.not.throw();
    });
  });

  // `deserialize` picks the spec fields out of the document, and it is the
  // picked copy that reaches `fromSubmission`, so this method bounds the
  // document itself before picking.
  describe('deserialize — the bounds cover the document, not the fields picked from it', () => {
    /** @param {import('../../src/spec/types.js').SpecBlob} doc */
    function refusalCode(doc) {
      try {
        FluxAppSpecV9.deserialize(doc, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        return err.errors[0]?.code;
      }
      return null;
    }

    it('refuses a document whose weight sits in a field it does not carry forward', () => {
      const doc = { ...minimalSpec(), leftovers: 'x'.repeat(3 * 1024 * 1024) };
      expect(refusalCode(doc)).to.equal(CODES.DOCUMENT_TOO_LARGE);
    });

    it('refuses a document nested past the depth limit outside the spec fields', () => {
      /** @type {unknown} */
      let nested = 'leaf';
      for (let i = 0; i < 200; i += 1) nested = { n: nested };
      expect(refusalCode({ ...minimalSpec(), leftovers: nested }))
        .to.equal(CODES.DOCUMENT_TOO_DEEP);
    });

    it('refuses a reserved property name outside the spec fields', () => {
      const leftovers = JSON.parse('{"__proto__": {"polluted": true}}');
      expect(refusalCode({ ...minimalSpec(), leftovers }))
        .to.equal(CODES.RESERVED_PROPERTY_NAME);
    });

    it('still reads a stored document that carries its event metadata', () => {
      const doc = {
        ...minimalSpec(), hash: 'h', height: 12, registeredAt: 1, _id: 'x',
      };
      expect(FluxAppSpecV9.deserialize(doc, { chain: Chain.MAIN }).name).to.equal(minimalSpec().name);
    });
  });

  describe('serialization', () => {
    it('signingPayload emits top-level keys in lexicographic order', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      // Read the order off the emitted text, not the object — the object
      // cannot hold the order being asserted, which is why ordering lives in
      // the serializer rather than in toCanonical().
      const emitted = topLevelKeys(spec.signingPayload());
      expect(emitted).to.deep.equal([...emitted].sort());
      expect(emitted).to.deep.equal(Object.keys(spec.toCanonical()).sort());
    });

    it('signingPayload sorts numeric component names as strings, not numerically', () => {
      // Component names may be purely numeric. A JavaScript object enumerates
      // these as 9 before 10 whatever order they were inserted in, so an
      // implementation that sorted an object and stringified it would emit a
      // different document here — and every other implementation would compute
      // a different contentHash from the same spec.
      /** @type {V9Submission} */
      const submission = minimalSpec();
      const component = Object.values(submission.components)[0];
      assert.exists(component);
      // Distinct host ports per component — they must not collide.
      /**
       * @param {string} name
       * @param {number} hostPort
       */
      const named = (name, hostPort) => {
        const copy = structuredClone(component);
        copy.name = name;
        for (const port of Object.values(copy.ports ?? {})) port.hostPort = hostPort;
        return copy;
      };
      submission.components = { 10: named('10', 31001), 9: named('9', 31002), web: named('web', 31003) };

      const spec = FluxAppSpecV9.fromSubmission(submission, { chain: Chain.MAIN });
      expect(Object.keys(spec.toCanonical().components)).to.deep.equal(['9', '10', 'web']);
      expect(spec.signingPayload()).to.include('"components":{"10":');
    });

    it('signingPayload is deterministic', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.signingPayload()).to.equal(spec.signingPayload());
    });

    it('contentHash is 64-char hex', () => {
      const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(spec.contentHash()).to.match(/^[0-9a-f]{64}$/);
    });

    it('different specs produce different hashes', () => {
      const a = FluxAppSpecV9.fromSubmission(minimalSpec({ name: 'app-a' }), { chain: Chain.MAIN });
      const b = FluxAppSpecV9.fromSubmission(minimalSpec({ name: 'app-b' }), { chain: Chain.MAIN });
      expect(a.contentHash()).to.not.equal(b.contentHash());
    });
  });

  describe('equals', () => {
    it('returns true for identical specs', () => {
      const a = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      const b = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
      expect(a.equals(b)).to.be.true;
    });

    it('returns false for different specs', () => {
      const a = FluxAppSpecV9.fromSubmission(minimalSpec({ instances: 3 }), { chain: Chain.MAIN });
      const b = FluxAppSpecV9.fromSubmission(minimalSpec({ instances: 5 }), { chain: Chain.MAIN });
      expect(a.equals(b)).to.be.false;
    });
  });

  describe('telemetry field', () => {
    // These features only work on the encrypted path, so every build in this
    // block is a private spec, through the private door. Without it the
    // encryption-forcing rules read the spec as cleartext and refuse it, which
    // is the point of those rules.
    /** @param {import('../../src/spec/types.js').SpecBlob} blob */
    const sealed = (blob) => FluxAppSpecV9.fromPrivateSubmission(blob, { chain: Chain.MAIN });
    // A plain spec, read as a document that already exists, for the tests of its own wire form.
    /** @param {unknown} blob */
    const read = (blob) => FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });

    it('defaults to null when absent from submission', () => {
      const spec = sealed(minimalSpec());
      expect(spec.telemetry).to.be.null;
    });

    it('accepts an explicit null telemetry', () => {
      const spec = sealed(minimalSpec({ telemetry: null }));
      expect(spec.telemetry).to.be.null;
    });

    it('constructs a Datadog variant when telemetry is populated', () => {
      const spec = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          apiKey: 'dd-test-key',
        },
      }));
      assert.isNotNull(spec.telemetry);
      expect(spec.telemetry?.provider).to.equal('datadog');
      assert.instanceOf(spec.telemetry, DatadogTelemetry);
      expect(spec.telemetry?.apiKey).to.equal('dd-test-key');
    });

    it('materializes site to datadoghq.com via withDefaults when omitted', () => {
      const spec = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          apiKey: 'dd-test-key',
        },
      }));
      assert.instanceOf(spec.telemetry, DatadogTelemetry);
      expect(spec.telemetry?.site).to.equal('datadoghq.com');
    });

    it('preserves a user-supplied non-default site', () => {
      const spec = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          site: 'datadoghq.eu',
          apiKey: 'dd-test-key',
        },
      }));
      assert.instanceOf(spec.telemetry, DatadogTelemetry);
      expect(spec.telemetry?.site).to.equal('datadoghq.eu');
    });

    it('includes telemetry in toCanonical output (present when populated)', () => {
      const spec = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          apiKey: 'dd-test-key',
        },
      }));
      const canonical = spec.toCanonical();
      expect(canonical.telemetry).to.deep.equal({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test-key',
      });
    });

    it('emits null telemetry in canonical form when absent', () => {
      const spec = sealed(minimalSpec());
      expect(spec.toCanonical().telemetry).to.be.null;
    });

    it('omits telemetry from serialize() when null (sparse form)', () => {
      const spec = read(minimalSpec());
      expect(spec.serialize()).to.not.have.property('telemetry');
    });

    it('omits default site from serialize() when populated', () => {
      const spec = read(minimalSpec({
        telemetry: {
          provider: 'datadog',
          apiKey: 'dd-test-key',
        },
      }));
      expect(spec.serialize().telemetry).to.deep.equal({
        provider: 'datadog',
        apiKey: 'dd-test-key',
      });
    });

    it('round-trips through toCanonical / fromSubmission', () => {
      const a = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          site: 'datadoghq.eu',
          apiKey: 'dd-test-key',
        },
      }));
      const b = sealed(a.toCanonical());
      expect(a.contentHash()).to.equal(b.contentHash());
    });

    it('contentHash differs when telemetry is added', () => {
      const a = sealed(minimalSpec());
      const b = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          apiKey: 'dd-test-key',
        },
      }));
      expect(a.contentHash()).to.not.equal(b.contentHash());
    });

    it('contentHash differs when site region changes', () => {
      const a = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          apiKey: 'dd-test-key',
        },
      }));
      const b = sealed(minimalSpec({
        telemetry: {
          provider: 'datadog',
          site: 'datadoghq.eu',
          apiKey: 'dd-test-key',
        },
      }));
      expect(a.contentHash()).to.not.equal(b.contentHash());
    });

    describe('encryption constraint (validateSemantics)', () => {
      it('rejects a non-null telemetry when context.encrypted === false', () => {
        const spec = read(minimalSpec({
          telemetry: {
            provider: 'datadog',
            apiKey: 'dd-test-key',
          },
        }));
        const errors = spec.validateSemantics({ encrypted: false });
        const telemetryErrors = errors.filter((e) => e.path.length === 1 && e.path[0] === 'telemetry');
        expect(telemetryErrors).to.have.length(1);
        expect(telemetryErrors[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
        expect(telemetryErrors[0]?.message).to.match(/requires an encrypted spec/);
      });

      it('refuses a non-null telemetry when the caller states nothing', () => {
        // Telemetry carries an API key, so it forces encryption. An unstated
        // envelope is read as cleartext, which is the only reading that does
        // not publish the key on a caller's oversight.
        let thrown;
        try {
          FluxAppSpecV9.fromSubmission(minimalSpec({
            telemetry: { provider: 'datadog', apiKey: 'dd-test-key' },
          }), { chain: Chain.MAIN });
        } catch (err) { thrown = err; }
        assert.instanceOf(thrown, ValidationError, 'telemetry must not build without a stated envelope');
        expect(thrown.errors.filter((e) => e.path[0] === 'telemetry')).to.have.length(1);
      });

      it('accepts a null telemetry even when context.encrypted === false', () => {
        const spec = FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN });
        const errors = spec.validateSemantics({ encrypted: false });
        expect(errors.filter((e) => e.path[0] === 'telemetry')).to.have.length(0);
      });
    });

    describe('otlp variant', () => {
      it('constructs an OTLP variant when telemetry is populated', () => {
        const spec = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        assert.isNotNull(spec.telemetry);
        expect(spec.telemetry?.provider).to.equal('otlp');
        assert.instanceOf(spec.telemetry, OtlpTelemetry);
        expect(spec.telemetry?.component).to.equal('web');
      });

      it('materializes port to 4318 via withDefaults when omitted', () => {
        const spec = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        assert.instanceOf(spec.telemetry, OtlpTelemetry);
        expect(spec.telemetry?.port).to.equal(4318);
      });

      it('preserves a user-supplied non-default port', () => {
        const spec = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web', port: 14318 },
        }));
        assert.instanceOf(spec.telemetry, OtlpTelemetry);
        expect(spec.telemetry?.port).to.equal(14318);
      });

      it('includes the fully materialized entry in toCanonical output', () => {
        const spec = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        expect(spec.toCanonical().telemetry).to.deep.equal({
          provider: 'otlp',
          component: 'web',
          port: 4318,
        });
      });

      it('omits default port from serialize()', () => {
        const spec = read(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        expect(spec.serialize().telemetry).to.deep.equal({
          provider: 'otlp',
          component: 'web',
        });
      });

      it('round-trips through toCanonical / fromSubmission', () => {
        const a = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web', port: 14318 },
        }));
        const b = sealed(a.toCanonical());
        expect(a.contentHash()).to.equal(b.contentHash());
      });

      it('contentHash differs between datadog and otlp sinks', () => {
        const a = sealed(minimalSpec({
          telemetry: { provider: 'datadog', apiKey: 'dd-test-key' },
        }));
        const b = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        expect(a.contentHash()).to.not.equal(b.contentHash());
      });

      it('is legal on a cleartext spec (carries no credential)', () => {
        const spec = read(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        const errors = spec.validateSemantics({ encrypted: false });
        expect(errors.filter((e) => e.path[0] === 'telemetry')).to.have.length(0);
      });

      it('reports the telemetry occurrence in arcaneRequiredFeatures()', () => {
        const spec = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        const arcane = spec.arcaneRequiredFeatures()
          .filter((e) => e.path.length === 1 && e.path[0] === 'telemetry');
        expect(arcane).to.have.length(1);
        expect(arcane[0]?.code).to.equal(CODES.ARCANE_REQUIRED);
        expect(arcane[0]?.message).to.match(/requires an ArcaneOS node/);
      });
    });

    describe('otlp log-shipping routing (app / components)', () => {
      it('accepts an inter-app collector when the app is a network-bearing dependency — component is the target app\'s, unchecked here', () => {
        const spec = sealed(minimalSpec({
          dependencies: { logstack: { network: true, onRemove: 'detach' } },
          telemetry: { provider: 'otlp', app: 'logstack', component: 'collector' },
        }));
        assert.instanceOf(spec.telemetry, OtlpTelemetry);
        expect(spec.telemetry?.app).to.equal('logstack');
        assert.instanceOf(spec.telemetry, OtlpTelemetry);
        expect(spec.telemetry?.component).to.equal('collector');
      });

      it('accepts a components send set naming declared components', () => {
        const base = minimalSpec();
        const otelagent = { ...base.components.web, name: 'otelagent' };
        delete otelagent.ports;
        const spec = sealed(minimalSpec({
          components: { web: base.components.web, otelagent },
          telemetry: { provider: 'otlp', component: 'otelagent', components: ['web'] },
        }));
        assert.instanceOf(spec.telemetry, OtlpTelemetry);
        expect(spec.telemetry?.components).to.deep.equal(['web']);
      });

      it('canonical preserves presence and absence — no materialization of app/components', () => {
        const routed = sealed(minimalSpec({
          dependencies: { logstack: { network: true, onRemove: 'detach' } },
          telemetry: { provider: 'otlp', app: 'logstack', component: 'collector', components: ['web'] },
        }));
        expect(routed.toCanonical().telemetry).to.deep.equal({
          provider: 'otlp', app: 'logstack', component: 'collector', components: ['web'], port: 4318,
        });

        const plain = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        expect(plain.toCanonical().telemetry).to.not.have.property('app');
        expect(plain.toCanonical().telemetry).to.not.have.property('components');
      });

      it('round-trips through toCanonical / fromSubmission with app and components set', () => {
        const a = read(minimalSpec({
          dependencies: { logstack: { network: true, onRemove: 'detach' } },
          telemetry: { provider: 'otlp', app: 'logstack', component: 'collector', components: ['web'] },
        }));
        const b = read(a.toCanonical());
        expect(a.contentHash()).to.equal(b.contentHash());
        expect(b.serialize().telemetry).to.deep.equal({
          provider: 'otlp', app: 'logstack', component: 'collector', components: ['web'],
        });
      });

      it('contentHash differs between same-app and inter-app routing of the same collector name', () => {
        const sameApp = sealed(minimalSpec({
          telemetry: { provider: 'otlp', component: 'web' },
        }));
        const interApp = sealed(minimalSpec({
          dependencies: { web: { network: true, onRemove: 'detach' } },
          telemetry: { provider: 'otlp', app: 'web', component: 'web' },
        }));
        expect(sameApp.contentHash()).to.not.equal(interApp.contentHash());
      });
    });
  });
});

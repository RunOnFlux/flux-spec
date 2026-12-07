import { expect } from 'chai';
import submissionSchema from '../../schemas/v9/submission.schema.js';
import canonicalSchema from '../../schemas/v9/canonical.schema.js';
import { SpecConstraintsV9 } from '../../src/constraints/SpecConstraintsV9.js';
import { RESERVED_PLATFORM_TLS_PREFIX } from '../../src/spec/FluxAppSpecV9.js';
import { isBannedHostPort } from '../../src/bannedHostPorts.js';
import {
  PLATFORM_VOLUME_ENTRIES, LEGACY_STAGING_ENTRY_PATTERN, isPlatformVolumeEntry,
} from '../../src/platformVolumeEntries.js';
import { validateSchema } from '../../src/schema.js';

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Limits live in two places, and only one of them is published.
 *
 * The JSON Schema is the contract an independent implementation validates
 * against — it ships in the package and carries its own `$id`. The class-side
 * checks in `validateSemantics` are for rules JSON Schema cannot express:
 * totals across an array, sums across components, XOR between fields, cycle
 * detection. `schema.js` states that split as the intended design.
 *
 * A limit that JSON Schema *can* express but that only exists class-side is
 * therefore invisible to every other implementation, and the two nodes
 * disagree about whether a gossiped message is valid — the divergence a shared
 * spec package exists to prevent.
 *
 * So: every expressible limit belongs in the schema, and where a limit is
 * necessarily written in both places, this file is the independent witness
 * that they say the same thing. Same role `featureConsistency.test.js` plays
 * for the on-chain bit numbers.
 */
describe('limit consistency — schema is the published contract', () => {
  const SCHEMAS = [submissionSchema, canonicalSchema];
  const subComponent = submissionSchema.$defs.component.properties;
  const canComponent = canonicalSchema.$defs.component.properties;

  describe('limits written in both the schema and the class must agree', () => {
    it('instances', () => {
      expect(submissionSchema.properties.instances.maximum)
        .to.equal(SpecConstraintsV9.maxInstances);
      expect(canonicalSchema.properties.instances.maximum)
        .to.equal(SpecConstraintsV9.maxInstances);
    });

    it('ports per component', () => {
      expect(subComponent.ports.maxProperties)
        .to.equal(SpecConstraintsV9.maxPortsPerComponent);
      expect(canComponent.ports.maxProperties)
        .to.equal(SpecConstraintsV9.maxPortsPerComponent);
    });

    it('mesh ports per component', () => {
      expect(subComponent.meshPorts.maxProperties)
        .to.equal(SpecConstraintsV9.maxMeshPortsPerComponent);
      expect(canComponent.meshPorts.maxProperties)
        .to.equal(SpecConstraintsV9.maxMeshPortsPerComponent);
    });

    it('dependency edges (dependencies)', () => {
      // The schemas' maxProperties is the enforcement; the constant exists
      // for consumers (frontends, FluxOS) to read. Pinning them together is
      // what keeps the published contract and the exported number one rule.
      expect(submissionSchema.properties.dependencies.maxProperties)
        .to.equal(SpecConstraintsV9.maxDependencies);
      expect(canonicalSchema.properties.dependencies.maxProperties)
        .to.equal(SpecConstraintsV9.maxDependencies);
    });

    it('mesh instance cap', () => {
      for (const schema of SCHEMAS) {
        expect(schema.allOf[0].then.properties.instances.maximum)
          .to.equal(SpecConstraintsV9.maxMeshInstances);
      }
    });
  });

  describe('the names and numbers the platform reserves', () => {
    // These are enforced by the schemas — that is what makes an independent
    // implementation refuse the same document we do. The constants remain
    // because consumers read them: the CLI prints them, FluxOS mirrors the
    // banned ports in its own config. Two statements of one rule, so each is
    // checked against the other by BEHAVIOUR rather than by spelling: a regex
    // that happens to be written differently is fine, a regex that admits a
    // different set is not.
    // `validateSchema` caches its compiled validator on the schema OBJECT, so a
    // probe builds its wrapper once and reuses it. Building one per value would
    // compile a fresh validator per value — 65,535 of them for the port sweep.
    let wrapperId = 0;
    /** @param {object} subschema */
    const probe = (subschema) => {
      wrapperId += 1;
      const wrapper = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: `https://runonflux.io/schemas/test/limit-consistency-${wrapperId}.json`,
        ...subschema,
      };
      return (/** @type {unknown} */ value) => validateSchema(value, wrapper).length === 0;
    };

    it('banned host ports — every port 1-65535 agrees with isBannedHostPort', () => {
      for (const schema of SCHEMAS) {
        const accepts = probe(schema.$defs.hostPort);
        const disagree = [];
        for (let port = 1; port <= 65535; port += 1) {
          if (accepts(port) === isBannedHostPort(port)) disagree.push(port);
        }
        expect(disagree, 'ports the schema and isBannedHostPort disagree about').to.deep.equal([]);
      }
    });

    it('reserved mount sources are the platform entries, and the schema agrees with isPlatformVolumeEntry', () => {
      const refused = [
        ...PLATFORM_VOLUME_ENTRIES,
        '.flux-op-0f1e2d3c-4b5a-4978-8877-66554433aabb',
      ];
      // 'backups' has never been a platform directory, and a name that merely
      // starts with the staging prefix is the owner's.
      const accepted = ['backups', '.flux-op-backups', '.flux-op-not-an-id', 'data', 'appdata'];
      for (const schema of SCHEMAS) {
        const { anyOf } = schema.$defs.mountSource.not;
        expect(anyOf[0].enum).to.deep.equal(SpecConstraintsV9.reservedMountSources);
        expect(anyOf[1].pattern).to.equal(LEGACY_STAGING_ENTRY_PATTERN);
        const accepts = probe(schema.$defs.mountSource);
        for (const name of refused) {
          expect(accepts(name), name).to.equal(false);
          expect(isPlatformVolumeEntry(name), name).to.equal(true);
        }
        for (const name of accepted) {
          expect(accepts(name), name).to.equal(true);
          expect(isPlatformVolumeEntry(name), name).to.equal(false);
        }
      }
    });

    it('blocked platform domains agree with isBlockedDomain', () => {
      const probes = [
        'runonflux.io', 'x.runonflux.io', 'a.b.runonflux.com', 'zelcore.io', 'x.zelcore.io',
        'notrunonflux.io', 'runonflux.io.example.com', 'example.com', 'my-runonflux.io',
      ];
      for (const schema of SCHEMAS) {
        const accepts = probe(schema.$defs.customDomain);
        for (const domain of probes) {
          expect(accepts(domain), domain)
            .to.equal(!SpecConstraintsV9.isBlockedDomain(domain));
        }
      }
    });

    it('stignore patterns agree with validateStignorePattern on every rule the schema holds', () => {
      const probes = [
        '*.log', '!keep.log', '{a,b}', '{unclosed', 'a\\', '#notadirective', '// comment', '!!',
        '(?d)*.log', '!(?i)x', '!x', '../secret', 'a/../b', '..', '!..', 'a/..',
        '..x', 'x..', '.stfolder', 'a/.stfolder/b', '.stfolderx', '!.stignore', '.STFOLDER',
        '.stversions', '.sttmp', 'x/.sttmp',
        '#include x', '#includex', '#include', '!#include x', '#escape=@', '#escape', '!#escape=@',
        ' #include x', '\u00a0#include x', '\u0085#include x', '\u3000x', ' x', 'x ', 'x\u00a0', '!',
      ];
      for (const schema of SCHEMAS) {
        const accepts = probe(schema.$defs.stignorePattern);
        for (const value of probes) {
          expect(accepts(value), value)
            .to.equal(SpecConstraintsV9.validateStignorePattern(value).valid);
        }
      }
    });

    it('the [...] range grammar is held by validateStignorePattern alone', () => {
      // The schema cannot state it; the door runs the function on every line it accepts.
      const malformed = ['[unclosed', '[]', '[!]', '[a-]', '[z-a]', '[a-bc]', '[\\'];
      const wellFormed = ['[abc]', '[a-z]', '[!a-z]', '[ab-c]', '[-a]', '[a\\]b]', '//[unclosed'];
      for (const schema of SCHEMAS) {
        const accepts = probe(schema.$defs.stignorePattern);
        for (const value of malformed) {
          expect(accepts(value), value).to.equal(true);
          expect(SpecConstraintsV9.validateStignorePattern(value).valid, value).to.equal(false);
        }
        for (const value of wellFormed) {
          expect(accepts(value), value).to.equal(true);
          expect(SpecConstraintsV9.validateStignorePattern(value).valid, value).to.equal(true);
        }
      }
    });

    it('the platform TLS subtree the schemas close is the one spec-backend delivers to', () => {
      // A mount destination is refused under this prefix; the platform writes
      // the cert there. The prefix is exported so both sides derive from one
      // value, and this is where the schemas' copy is held to it.
      for (const schema of SCHEMAS) {
        const closed = schema.$defs.mount.properties.destination.not.pattern;
        const prefix = RESERVED_PLATFORM_TLS_PREFIX.replace(/\./g, '\\.');
        expect(closed).to.equal(`^${prefix}(?:/|$)`);
      }
    });

    it('the atomic-content namespace is one pattern in all three places it appears', () => {
      // "atomic slots live here", "nothing else does", and "a cross-mount never
      // does" are three rules about one directory. Written three times because
      // JSON Schema has no way to name a pattern; held to one value here.
      for (const schema of SCHEMAS) {
        const patterns = [
          schema.$defs.mount.allOf[5].then.properties.destination.pattern,
          schema.$defs.mount.allOf[6].then.properties.destination.not.pattern,
          schema.$defs.crossComponentMount.properties.destination.not.pattern,
        ];
        expect(new Set(patterns).size, `three spellings: ${patterns.join(' | ')}`).to.equal(1);
        // and it is the parent of the platform TLS subtree, not a sibling of it
        expect(RESERVED_PLATFORM_TLS_PREFIX.startsWith('/io.runonflux/')).to.equal(true);
        expect(patterns[0]).to.equal('^/io\\.runonflux(?:/|$)');
      }
    });
  });

  describe('every array the schema accepts is bounded', () => {
    // An unbounded array in the published contract is an unbounded array for
    // anyone implementing against it, whatever this codebase does class-side.
    const exempt = new Set([
      // Bounded by their own `enum` plus `uniqueItems`: there are only so many
      // distinct values to list.
      'haproxyHttp.retries.retryOn',
      'haproxyTcp.retries.retryOn',
      // Total-size capped class-side in bytes, which JSON Schema cannot say.
      'component.cmd',
      'component.entrypoint',
      'component.preStop.cmd',
    ]);

    // Also drop bare numeric segments: walk() joins keys with dots, so a oneOf
    // branch index arrives as its own `.1` segment rather than `[1]`.
    /** @param {string} p */
    const clean = (p) => p.replace(/\.(properties|\$defs|oneOf|anyOf|items|additionalProperties)(\[\d+\])?/g, '').replace(/\.\d+/g, '');

    /**
     * Every object node of a schema, with its dotted path.
     * @param {unknown} node
     * @param {string} [path]
     * @returns {Generator<[string, Record<string, unknown>]>}
     */
    function* walk(node, path = '') {
      if (node === null || typeof node !== 'object') return;
      if (isRecord(node)) yield [path, node];
      for (const [k, v] of Object.entries(node)) yield* walk(v, path ? `${path}.${k}` : k);
    }

    /** @type {[string, typeof submissionSchema | typeof canonicalSchema][]} */
    const schemas = [['submission', submissionSchema], ['canonical', canonicalSchema]];
    for (const [name, schema] of schemas) {
      it(`${name}: no array is missing maxItems`, () => {
        const unbounded = [];
        for (const [path, node] of walk(schema)) {
          if (![node['type']].flat().includes('array') || node['maxItems'] !== undefined) continue;
          const label = clean(path);
          if ([...exempt].some((e) => label.endsWith(e))) continue;
          unbounded.push(label);
        }
        expect(unbounded, `unbounded arrays in the ${name} schema`).to.deep.equal([]);
      });
    }
  });

  describe('every patterned string the schema accepts is bounded', () => {
    // A pattern bounds length only if it is anchored AND has no open-ended
    // quantifier. `^[a-z]+$` is anchored and still unlimited, so anchoring
    // alone is not the test — this probes for an actual long match.
    /** @param {string} pattern */
    function admitsLongInput(pattern) {
      let re;
      try { re = new RegExp(pattern); } catch { return false; }
      const long = 'a0-'.repeat(2000);
      return [long, `1${long}`, `0x${long}`,
        `https://storage.runonflux.io/v1/contacts/${long}`].some((c) => re.test(c));
    }

    /**
     * Every object node of a schema, with its dotted path.
     * @param {unknown} node
     * @param {string} [path]
     * @returns {Generator<[string, Record<string, unknown>]>}
     */
    function* walk(node, path = '') {
      if (node === null || typeof node !== 'object') return;
      if (isRecord(node)) yield [path, node];
      for (const [k, v] of Object.entries(node)) yield* walk(v, path ? `${path}.${k}` : k);
    }
    // Also drop bare numeric segments: walk() joins keys with dots, so a oneOf
    // branch index arrives as its own `.1` segment rather than `[1]`.
    /** @param {string} p */
    const clean = (p) => p.replace(/\.(properties|\$defs|oneOf|anyOf|items|additionalProperties)(\[\d+\])?/g, '').replace(/\.\d+/g, '');

    /** @type {[string, typeof submissionSchema | typeof canonicalSchema][]} */
    const schemas = [['submission', submissionSchema], ['canonical', canonicalSchema]];
    for (const [name, schema] of schemas) {
      it(`${name}: no patterned string accepts unlimited length`, () => {
        const unbounded = [];
        for (const [path, node] of walk(schema)) {
          const { pattern } = node;
          if (![node['type']].flat().includes('string') || typeof pattern !== 'string') continue;
          if (node['maxLength'] !== undefined) continue;
          if (admitsLongInput(pattern)) unbounded.push(clean(path));
        }
        expect(unbounded, `patterns admitting unlimited input in the ${name} schema`)
          .to.deep.equal([]);
      });
    }
  });

  describe('contacts.storageRef is closed at both ends', () => {
    /** @type {[string, typeof submissionSchema | typeof canonicalSchema][]} */
    const schemas = [['submission', submissionSchema], ['canonical', canonicalSchema]];
    for (const [name, schema] of schemas) {
      it(`${name}: anchored, character-restricted and length-capped`, () => {
        const ref = schema.properties.contacts.properties.storageRef;
        expect(ref.pattern.endsWith('$'), 'pattern must be anchored').to.equal(true);
        expect(ref.maxLength, 'must carry a length cap').to.be.a('number');

        const re = new RegExp(ref.pattern);
        const prefix = 'https://storage.runonflux.io/v1/contacts/';
        // The shape every historical value takes.
        expect(re.test(`${prefix}288644296997341`)).to.equal(true);
        // The re-targeting and injection shapes an unanchored prefix admits.
        for (const bad of [
          `${prefix}../../../etc/passwd`,
          `${prefix}@evil.example.com/`,
          `${prefix}x?next=https://evil.example.com`,
          `${prefix}x%0d%0aHost:evil.example.com`,
          `${prefix}x#@evil.example.com`,
          prefix + 'A'.repeat(1000),
        ]) {
          expect(re.test(bad), `must reject ${bad.slice(prefix.length, prefix.length + 30)}`)
            .to.equal(false);
        }
      });
    }
  });
});

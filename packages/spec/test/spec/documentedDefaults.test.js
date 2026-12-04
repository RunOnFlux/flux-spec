import { expect } from 'chai';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import submissionSchema from '../../schemas/v9/submission.schema.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';

/**
 * What an omitted field becomes is part of the contract.
 *
 * The canonical form requires every field, and `withDefaults` is what puts them
 * there — so a field the author leaves out still ends up in the document that
 * gets hashed and signed. An implementation reading our published schema has to
 * arrive at the same document from the same submission, and the only thing that
 * can tell it what value to use is the schema's own `default`.
 *
 * A default that lives only in the class is therefore a field where an
 * independent implementation produces a different canonical form, a different
 * content hash, and a signature neither side can verify — for a spec both sides
 * consider valid. `rootFsGb` is the sharpest of them: it is what the node
 * reserves and what the owner is charged for.
 *
 * So this submits specimens, takes the canonical form, and holds every value the
 * author did not write to what the schema says it would be. Specimens rather
 * than a walk of the schema, because a default only exists once its parent does:
 * a mount's `uid` is unreachable until something declares a mount.
 */
describe('documented defaults — an omitted field is the schema\'s answer, not the class\'s', () => {
  const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';

  const base = (overrides = {}) => ({
    version: 9,
    name: 'testapp',
    description: 'test',
    owner: OWNER,
    instances: 3,
    ttl: 86400,
    contacts: { email: ['admin@example.com'] },
    // Only what the submission schema requires. Anything more would hide the
    // field it supplies — this suite exists to see what an author leaves out.
    components: {
      web: { name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300 },
    },
    ...overrides,
  });

  // Between them these reach every field that has a default: a default is only
  // materialised once the object holding it exists.
  const SPECIMENS = {
    'nothing optional supplied': base(),

    'contacts by storage reference': base({
      contacts: { storageRef: 'https://storage.runonflux.io/v1/contacts/288644296997341' },
    }),

    'storage, ports and a marketplace listing': base({
      marketplace: { templateId: '0123abcd-4567-89ab-cdef-0123456789ab', templateVersion: 1 },
      components: {
        web: {
          name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300,
          ports: { http: { containerPort: 80, hostPort: 31000 } },
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/data': { source: 'data', destination: '/data' } },
            sync: { mode: 'sync' },
          },
          shutdown: { gracefulTimeout: 30 },
          preStop: { type: 'exec', timeout: 10, cmd: ['x'] },
          livenessProbe: { cmd: ['true'] },
        },
        api: {
          name: 'api', image: 'nginx:latest', cpu: 0.5, memory: 300,
          persistentStorage: {
            sizeGb: 5,
            mounts: {},
            crossComponentMounts: {
              '/shared': { destination: '/shared', sourceComponent: 'web', source: 'data' },
            },
          },
          dependsOn: { web: { condition: 'started' } },
        },
      },
    }),

    'an http load balancer with every optional block present': base({
      components: {
        web: {
          name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300,
          ports: { http: { containerPort: 80, hostPort: 31000 } },
          loadBalancing: {
            http: {
              provider: 'haproxy',
              mode: 'http',
              healthCheck: {},
              timeouts: {},
              retries: {},
              stickySessions: {},
              drain: {},
              backendTls: { verify: 'none' },
            },
          },
        },
      },
    }),

    'app-to-app dependency edges of each strength, one left to its default': base({
      dependencies: {
        wantedapp: { strength: 'wants' },
        boundapp: { strength: 'boundTo' },
        neededapp: { onRemove: 'detach' },
      },
    }),

    // Telemetry carries a credential, which only a private spec may submit, so
    // these are read as documents that already exist. Both sinks, because each
    // has defaults of its own.
    'a datadog telemetry sink': [base({
      telemetry: { provider: 'datadog', apiKey: 'k'.repeat(32) },
    }), { purpose: ValidationPurpose.INSPECTION }],

    'an otlp telemetry sink': [base({
      telemetry: { provider: 'otlp', component: 'web' },
    }), { purpose: ValidationPurpose.INSPECTION }],

    'a mesh app with mesh ports': base({
      network: { mesh: true },
      components: {
        web: {
          name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300,
          meshPorts: { peer: { containerPort: 2380 } },
        },
      },
    }),
  };

  /**
   * Values the schema cannot state, each because the value is computed from
   * something else in the document rather than being a constant. A static
   * `default` here would be a lie an independent implementation would copy.
   */
  const DERIVED = new Map([
    ['.instances', 'the replica count, when the assignment names replicas'],
    ['.placement', 'the default object is the static half; `mode` is added by derive'],
    ['.placement.mode', 'derived from the assignment — none, candidate or pinned'],
    ['.placement.targetIps', 'derived from the assignment keys for a pinned app'],
    ['.placement.targetOutpoints', 'derived from the assignment keys for a pinned app'],
    ['.dependencies.*.after', "boundTo edges are ordered, the others are not — it follows `strength`"],
    ['.dependencies.*.onRemove', 'forced by `strength`: wants detaches, boundTo cascades'],
  ]);

  const deref = (node) => {
    let current = node;
    const seen = new Set();
    while (current && current.$ref && !seen.has(current.$ref)) {
      seen.add(current.$ref);
      let target = submissionSchema;
      for (const segment of current.$ref.replace(/^#\//, '').split('/')) target = target?.[segment];
      const { $ref, ...rest } = current;
      current = { ...target, ...rest };
    }
    return current;
  };

  // The branch of a oneOf/anyOf the VALUE took — the null one or the object one.
  // The choice carries the default, so it is read from the choice, not the branch.
  function branchFor(node, value) {
    const resolved = deref(node);
    if (!resolved) return undefined;
    // A node carrying its own `properties` alongside a oneOf is using the choice
    // to state a rule ACROSS its fields — contacts' email-XOR-storageRef — not to
    // offer alternative shapes. Its own properties are the field definitions.
    if (resolved.properties) return resolved;
    for (const keyword of ['oneOf', 'anyOf']) {
      if (!Array.isArray(resolved[keyword])) continue;
      const branches = resolved[keyword].map(deref);
      if (value === null) {
        const nullBranch = branches.find((b) => b.type === 'null');
        if (nullBranch) return { ...nullBranch, default: resolved.default };
      }
      const candidates = branches.filter((b) => b.type !== 'null');
      // A discriminated union: the branch whose constant field the value carries.
      // Without this, telemetry's otlp sink is read against the datadog branch
      // and every field only otlp declares goes unchecked.
      const discriminated = candidates.find((b) => Object.entries(b.properties || {})
        .some(([name, prop]) => 'const' in deref(prop) && value?.[name] === deref(prop).const));
      const chosen = discriminated || candidates[0];
      if (chosen) return { ...chosen, default: resolved.default };
    }
    return resolved;
  }

  const generalise = (path) => path.replace(/\.(components|mounts|crossComponentMounts|ports|meshPorts|loadBalancing|dependencies|replicaOverrides)\.[^.]+/g, '.$1.*');

  const split = (specimen) => (Array.isArray(specimen) ? specimen : [specimen, {}]);

  /**
   * Submit a specimen, take its canonical form, and read every value the author
   * did not write against what the schema says that value would be.
   *
   * @returns {{problems: string[], checked: Set<string>}} what disagrees, and
   *   which fields were actually looked at — the second is what stops a
   *   specimen that supplies a field from being mistaken for coverage of it.
   */
  function inspect(specimen) {
    const [submission, context] = split(specimen);

    const authored = new Set();
    (function mark(value, path) {
      authored.add(path);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(value)) mark(child, `${path}.${key}`);
      }
    }(submission, ''));

    const problems = [];
    const checked = new Set();
    (function walk(value, node, path) {
      const schema = branchFor(node, value);
      if (!schema) return;
      const general = generalise(path);
      if (!authored.has(path)) {
        checked.add(general);
        if (!DERIVED.has(general) && !DERIVED.has(path)) {
          if (!('default' in schema)) {
            problems.push(`${general} is filled with ${JSON.stringify(value)} and the schema says nothing`);
          } else if (JSON.stringify(schema.default) !== JSON.stringify(value)) {
            problems.push(`${general}: schema says ${JSON.stringify(schema.default)}, the class fills ${JSON.stringify(value)}`);
          }
        }
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(value)) {
          const childSchema = schema.properties?.[key] ?? schema.additionalProperties;
          if (childSchema) walk(child, childSchema, `${path}.${key}`);
        }
      }
    }(FluxAppSpecV9.fromSubmission(submission, context).toCanonical(), submissionSchema, ''));

    return { problems: [...new Set(problems)], checked };
  }

  for (const [label, specimen] of Object.entries(SPECIMENS)) {
    it(label, () => {
      expect(inspect(specimen).problems).to.deep.equal([]);
    });
  }

  it('every default the schema declares is one a specimen exercises', () => {
    // A `default` no specimen reaches is a claim nothing checks.
    const declared = new Set();
    (function walk(node, instancePath, seen) {
      const resolved = deref(node);
      if (!resolved || typeof resolved !== 'object') return;
      if ('default' in resolved) declared.add(instancePath);
      const key = `${instancePath}|${JSON.stringify(node.$ref ?? '')}`;
      if (seen.has(key)) return;
      const next = new Set(seen).add(key);
      for (const [name, child] of Object.entries(resolved.properties || {})) {
        walk(child, `${instancePath}.${name}`, next);
      }
      if (resolved.additionalProperties && typeof resolved.additionalProperties === 'object') {
        walk(resolved.additionalProperties, `${instancePath}.*`, next);
      }
      for (const keyword of ['oneOf', 'anyOf', 'allOf']) {
        for (const branch of resolved[keyword] || []) walk(branch, instancePath, next);
      }
    }(submissionSchema, '', new Set()));

    const exercised = new Set();
    for (const specimen of Object.values(SPECIMENS)) {
      for (const path of inspect(specimen).checked) exercised.add(path);
    }

    const unexercised = [...declared].filter((path) => !exercised.has(path)).sort();
    expect(unexercised, 'defaults the schema declares that no specimen produces')
      .to.deep.equal([]);
  });

  it('every exemption names a field some specimen actually reaches', () => {
    // An exemption for a field nothing produces is a rule nobody is checking.
    const reached = new Set();
    for (const specimen of Object.values(SPECIMENS)) {
      const [submission, context] = split(specimen);
      (function walk(value, path) {
        reached.add(generalise(path));
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
        }
      }(FluxAppSpecV9.fromSubmission(submission, context).toCanonical(), ''));
    }
    const unreached = [...DERIVED.keys()].filter((path) => !reached.has(path));
    expect(unreached, 'exemptions for fields no specimen produces').to.deep.equal([]);
  });
});

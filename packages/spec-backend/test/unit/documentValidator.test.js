/**
 * Structured-entry coverage for the legacy document validators.
 *
 * These validators are exercised end-to-end through the v1-v8 classes
 * elsewhere (invalid-specs, legacyNegativeValidation). What a consumer branches
 * on is the `code` and the `path`, so that is what is pinned here: one
 * assertion per construction site.
 */

import { assert, expect } from 'chai';
import { ValidationError, CODES, Chain } from '@runonflux/flux-spec';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import { FluxAppSpecV2 } from '../../src/spec/FluxAppSpecV2.js';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import {
  assertDocumentObject,
  rejectUnknownKeys,
  rejectUnknownComponentKeys,
  rejectDeprecatedKeys,
  rejectDeprecatedComponentKeys,
  validateCommonFields,
  validateFlatFields,
  validateCompose,
  validateInstances,
  validateContactsGeo,
  validateExpire,
  validateNodesStaticip,
  assertSemanticValid,
  assertCapacityValid,
  DEPRECATED_TIERED_KEYS,
} from '../../src/validation/documentValidator.js';

/**
 * A legacy spec class, read for the two doors every one of them has.
 * @typedef {{
 *   name: string,
 *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 * }} LegacyDoors
 */

/** @type {Array<'fromSubmission'|'deserialize'>} */
const DOORS = ['fromSubmission', 'deserialize'];

/**
 * The single entry a validator threw, or a failed assertion saying it did not.
 * @param {() => unknown} fn
 * @returns {import('@runonflux/flux-spec').ErrorEntry}
 */
function entryOf(fn) {
  /** @type {unknown} */
  let caught;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  assert.instanceOf(caught, ValidationError, 'expected a ValidationError');
  expect(caught.errors).to.have.length(1);
  const [entry] = caught.errors;
  assert.exists(entry);
  return entry;
}

function flatDoc(over = {}) {
  return {
    version: 1,
    name: 'myapp',
    description: 'desc',
    owner: '1abc',
    repotag: 'nginx:latest',
    cpu: 0.5,
    ram: 300,
    hdd: 5,
    containerData: '/data',
    ...over,
  };
}

function component(over = {}) {
  return {
    name: 'web', repotag: 'nginx:latest', cpu: 0.5, ram: 300, hdd: 5, ...over,
  };
}

describe('documentValidator — unknown and deprecated keys', () => {
  const known = new Set(['version', 'name']);

  it('reports an unknown top-level key at the document root', () => {
    const entry = entryOf(() => rejectUnknownKeys({ version: 1, surprise: 1 }, known));
    expect(entry.code).to.equal(CODES.UNKNOWN_FIELD);
    expect(entry.path).to.deep.equal([]);
    expect(entry.meta?.['fields']).to.deep.equal(['surprise']);
  });

  it('carries every unknown key structurally, not only in the prose', () => {
    const entry = entryOf(() => rejectUnknownKeys({ a: 1, b: 2 }, known));
    expect(entry.meta?.['fields']).to.deep.equal(['a', 'b']);
    expect(entry.message).to.match(/a, b/);
  });

  it('accepts a blob whose keys are all known', () => {
    expect(() => rejectUnknownKeys({ version: 1, name: 'x' }, known)).to.not.throw();
  });

  it('reports an unknown component key at that component', () => {
    const entry = entryOf(() => rejectUnknownComponentKeys(
      [component({ surprise: 1 })], new Set(['name', 'repotag', 'cpu', 'ram', 'hdd']),
    ));
    expect(entry.code).to.equal(CODES.UNKNOWN_FIELD);
    expect(entry.path).to.deep.equal(['compose', 'web']);
    expect(entry.meta).to.include({ component: 'web' });
    expect(entry.meta?.['fields']).to.deep.equal(['surprise']);
  });

  it('separates a deprecated key from an unknown one by code alone', () => {
    // Both land at the document root with the key only in `meta.fields`; the
    // code is the whole difference between "we stopped accepting this" and
    // "we have never heard of it".
    const deprecated = entryOf(() => rejectDeprecatedKeys(
      { tiered: true }, DEPRECATED_TIERED_KEYS,
    ));
    const unknown = entryOf(() => rejectUnknownKeys({ tiered: true }, known));
    expect(deprecated.path).to.deep.equal(unknown.path);
    expect(deprecated.code).to.equal(CODES.DEPRECATED_FIELD);
    expect(unknown.code).to.equal(CODES.UNKNOWN_FIELD);
    expect(deprecated.meta?.['fields']).to.deep.equal(['tiered']);
  });

  it('separates the same pair at component level', () => {
    const compose = [component({ cpubamf: 2 })];
    const deprecated = entryOf(() => rejectDeprecatedComponentKeys(
      compose, DEPRECATED_TIERED_KEYS,
    ));
    const unknown = entryOf(() => rejectUnknownComponentKeys(
      compose, new Set(['name', 'repotag', 'cpu', 'ram', 'hdd']),
    ));
    expect(deprecated.path).to.deep.equal(['compose', 'web']);
    expect(unknown.path).to.deep.equal(['compose', 'web']);
    expect(deprecated.code).to.equal(CODES.DEPRECATED_FIELD);
    expect(unknown.code).to.equal(CODES.UNKNOWN_FIELD);
  });

  it('is a no-op when a version declares no deprecated keys', () => {
    expect(() => rejectDeprecatedKeys({ tiered: true }, new Set())).to.not.throw();
    expect(() => rejectDeprecatedKeys({ tiered: true }, undefined)).to.not.throw();
    expect(() => rejectDeprecatedComponentKeys([component()], new Set())).to.not.throw();
  });
});

describe('documentValidator — common fields', () => {
  it('reports a non-object document at the root as a type failure', () => {
    for (const bad of [null, undefined, 'a string', 42, []]) {
      const entry = entryOf(() => validateCommonFields(bad, 1));
      expect(entry.code, String(bad)).to.equal(CODES.WRONG_TYPE);
      expect(entry.path).to.deep.equal([]);
      expect(entry.meta).to.include({ expected: 'object' });
    }
  });

  it('reports a version disagreement as VERSION_MISMATCH, both numbers in meta', () => {
    const entry = entryOf(() => validateCommonFields(flatDoc({ version: 2 }), 1));
    expect(entry.code).to.equal(CODES.VERSION_MISMATCH);
    expect(entry.path).to.deep.equal(['version']);
    expect(entry.meta).to.include({ expected: 1, actual: 2 });
    expect(entry.value).to.equal(2);
  });

  it('separates an absent name from a mistyped one from an empty one', () => {
    const missing = entryOf(() => validateCommonFields(flatDoc({ name: undefined }), 1));
    expect(missing.code).to.equal(CODES.MISSING_FIELD);
    expect(missing.path).to.deep.equal(['name']);

    const mistyped = entryOf(() => validateCommonFields(flatDoc({ name: 7 }), 1));
    expect(mistyped.code).to.equal(CODES.WRONG_TYPE);
    expect(mistyped.meta).to.include({ expected: 'string' });
    expect(mistyped.value).to.equal(7);

    const empty = entryOf(() => validateCommonFields(flatDoc({ name: '' }), 1));
    expect(empty.code).to.equal(CODES.INVALID_VALUE);
    expect(empty.path).to.deep.equal(['name']);
  });

  it('requires description to be a string but lets it be empty', () => {
    const entry = entryOf(() => validateCommonFields(flatDoc({ description: undefined }), 1));
    expect(entry.code).to.equal(CODES.MISSING_FIELD);
    expect(entry.path).to.deep.equal(['description']);
    expect(() => validateCommonFields(flatDoc({ description: '' }), 1)).to.not.throw();
  });

  it('reports a missing owner at owner', () => {
    const entry = entryOf(() => validateCommonFields(flatDoc({ owner: null }), 1));
    expect(entry.code).to.equal(CODES.MISSING_FIELD);
    expect(entry.path).to.deep.equal(['owner']);
  });

  it('accepts a well-formed document', () => {
    expect(() => validateCommonFields(flatDoc(), 1)).to.not.throw();
  });
});

describe('documentValidator — flat v1-v3 fields', () => {
  it('reports a missing repotag', () => {
    const entry = entryOf(() => validateFlatFields(flatDoc({ repotag: undefined })));
    expect(entry.code).to.equal(CODES.MISSING_FIELD);
    expect(entry.path).to.deep.equal(['repotag']);
  });

  it('reports each missing resource at its own field', () => {
    for (const field of ['cpu', 'ram', 'hdd']) {
      const entry = entryOf(() => validateFlatFields(flatDoc({ [field]: undefined })));
      expect(entry.code, field).to.equal(CODES.MISSING_FIELD);
      expect(entry.path).to.deep.equal([field]);
    }
  });

  it('reports a stringly-typed resource as a type failure', () => {
    const entry = entryOf(() => validateFlatFields(flatDoc({ cpu: '0.5' })));
    expect(entry.code).to.equal(CODES.WRONG_TYPE);
    expect(entry.path).to.deep.equal(['cpu']);
    expect(entry.meta).to.include({ expected: 'number' });
    expect(entry.value).to.equal('0.5');
  });

  it('lets containerData be empty but not absent', () => {
    expect(() => validateFlatFields(flatDoc({ containerData: '' }))).to.not.throw();
    const entry = entryOf(() => validateFlatFields(flatDoc({ containerData: undefined })));
    expect(entry.path).to.deep.equal(['containerData']);
  });
});

describe('documentValidator — compose', () => {
  it('reports an absent compose as missing and a mistyped one as wrong', () => {
    const missing = entryOf(() => validateCompose(undefined));
    expect(missing.code).to.equal(CODES.MISSING_FIELD);
    expect(missing.path).to.deep.equal(['compose']);

    const mistyped = entryOf(() => validateCompose('web'));
    expect(mistyped.code).to.equal(CODES.WRONG_TYPE);
    expect(mistyped.meta).to.include({ expected: 'array' });
  });

  it('refuses a compose that declares no component at all', () => {
    // An app with no container is not an app. v9 states it as minProperties: 1
    // on components and OUT_OF_RANGE is the code that produces, so both refuse
    // it in one vocabulary.
    const entry = entryOf(() => validateCompose([]));
    expect(entry.code).to.equal(CODES.OUT_OF_RANGE);
    expect(entry.path).to.deep.equal(['compose']);
    expect(entry.meta).to.include({ minItems: 1 });
  });

  it('refuses a port list entry that is not a port', () => {
    // A port list entry must be a port number: one that cannot exist would reach
    // the chain signed and paid for and never run.
    for (const bad of ['not-a-port', null, -1, 0, 99999, 443.5]) {
      const entry = entryOf(() => validateCompose([component({ ports: [bad] })]));
      expect(entry.code, JSON.stringify(bad)).to.equal(CODES.OUT_OF_RANGE);
      expect(entry.path, JSON.stringify(bad)).to.deep.equal(['compose', 'web', 'ports']);
      expect(entry.value, JSON.stringify(bad)).to.deep.equal(bad);
    }
    // containerPorts is held to the same rule
    const cp = entryOf(() => validateCompose([component({ containerPorts: [70000] })]));
    expect(cp.path).to.deep.equal(['compose', 'web', 'containerPorts']);
  });

  it('refuses two components sharing a name, pointing at the repeat', () => {
    // Every consumer keys components by name, so a repeat resolves to one
    // component. v9 cannot express the shape at all — its components arrive as
    // an object keyed by name — so the rule is asserted only for v4-v8.
    const entry = entryOf(() => validateCompose([
      component({ name: 'web', ports: [31000] }),
      component({ name: 'web', ports: [31001] }),
    ]));
    expect(entry.code).to.equal(CODES.DUPLICATE_VALUE);
    expect(entry.path).to.deep.equal(['compose', 1, 'name']);
    expect(entry.message, 'the owner is told which name repeats').to.contain('web');
  });

  it('counts the capacity of both components once they cannot share a name', () => {
    // The consequence, not the mechanism. Two components at 8 CPU clear a
    // 15-core cap when only one of them survives to be counted. The control
    // holds the same pair under distinct names, where the refusal is the
    // capacity rule's rather than this one's.
    const duplicate = entryOf(() => validateCompose([
      component({ name: 'web', cpu: 8 }),
      component({ name: 'web', cpu: 8 }),
    ]));
    expect(duplicate.code).to.equal(CODES.DUPLICATE_VALUE);

    expect(() => validateCompose([
      component({ name: 'web', cpu: 8 }),
      component({ name: 'web2', cpu: 8 }),
    ]), 'distinct names are this rule\'s business no longer').to.not.throw();
  });

  it('leaves a name that merely repeats a substring alone', () => {
    // The companion. The rule is equality of the whole name: a prefix and a
    // case variant both pass. Case folding is the v9 conversion's question.
    expect(() => validateCompose([
      component({ name: 'web' }),
      component({ name: 'web2' }),
      component({ name: 'Web' }),
    ])).to.not.throw();
  });

  it('refuses two components claiming the same host port, naming the other', () => {
    // A node binds the first and docker refuses the second: a container that
    // does not start, and nothing saying the spec asked for the port twice.
    // Refused at the document.
    const entry = entryOf(() => validateCompose([
      component({ name: 'alpha', ports: [31000] }),
      component({ name: 'beta', ports: [31000] }),
    ]));
    expect(entry.code).to.equal(CODES.DUPLICATE_VALUE);
    expect(entry.path).to.deep.equal(['compose', 'beta', 'ports']);
    expect(entry.message, 'the owner is told which other component holds it')
      .to.contain('alpha');
  });

  it('refuses one component claiming a host port twice', () => {
    // Docker binds a host port once — a second binding fails with `address
    // already in use`, so the container never starts. It is also what makes the
    // host port a component's port identity: `ports` is keyed by it, and a
    // repeat would resolve to one entry with the other binding gone. v9 refuses
    // the same shape across the whole spec.
    const entry = entryOf(() => validateCompose([
      component({ name: 'alpha', ports: [31000, 31000] }),
    ]));
    expect(entry.code).to.equal(CODES.DUPLICATE_VALUE);
    expect(entry.path).to.deep.equal(['compose', 'alpha', 'ports']);
  });

  it('leaves distinct ports alone, in one component and across two', () => {
    // The companion, and the canary for the two refusals above: a rule reaching
    // further than it should would take these with it.
    expect(() => validateCompose([
      component({ name: 'alpha', ports: [31000, 31002] }),
    ])).to.not.throw();
    expect(() => validateCompose([
      component({ name: 'alpha', ports: [31000] }),
      component({ name: 'beta', ports: [31001] }),
    ])).to.not.throw();
  });

  it('accepts a port written as a numeric string, which v2 and v3 all are', () => {
    // 4,650 port entries on chain are spelled this way and `Number()` reads them
    // identically. Refusing the spelling would refuse real history.
    expect(() => validateCompose([component({ ports: ['31443'], containerPorts: ['8080'] })]))
      .to.not.throw();
  });

  it('leaves WHICH ports are allowed to the node', () => {
    // 16127 is this node's own API port and install time refuses it by its
    // banned list. That a port is barred is a property of the host, not of the
    // spec, so the document validator has no opinion on it — and a rule that
    // rejected it here would be the wrong rule in the wrong place.
    expect(() => validateCompose([component({ ports: [16127] })])).to.not.throw();
  });

  it('addresses a non-object element by its index, as a number segment', () => {
    const entry = entryOf(() => validateCompose([component(), null]));
    expect(entry.code).to.equal(CODES.WRONG_TYPE);
    expect(entry.path).to.deep.equal(['compose', 1]);
    expect(entry.path[1]).to.be.a('number');
    expect(entry.field).to.equal('compose[1]');
  });

  it('addresses a nameless element by index — there is nothing else to call it', () => {
    const entry = entryOf(() => validateCompose([component({ name: undefined })]));
    expect(entry.code).to.equal(CODES.MISSING_FIELD);
    expect(entry.path).to.deep.equal(['compose', 0, 'name']);
  });

  it('addresses a named element by name', () => {
    const entry = entryOf(() => validateCompose([component({ repotag: undefined })]));
    expect(entry.code).to.equal(CODES.MISSING_FIELD);
    expect(entry.path).to.deep.equal(['compose', 'web', 'repotag']);
  });

  it('reports each component resource at its own field', () => {
    for (const field of ['cpu', 'ram', 'hdd']) {
      const entry = entryOf(() => validateCompose([component({ [field]: 'x' })]));
      expect(entry.code, field).to.equal(CODES.WRONG_TYPE);
      expect(entry.path).to.deep.equal(['compose', 'web', field]);
    }
  });

  it('keeps a component name that contains a dot as one segment', () => {
    // The reason the path is an array: `compose.web.api.cpu` cannot be split
    // back into the component that failed.
    const entry = entryOf(() => validateCompose([component({ name: 'web.api', cpu: 'x' })]));
    expect(entry.path).to.deep.equal(['compose', 'web.api', 'cpu']);
    expect(entry.path[1]).to.equal('web.api');
    expect(entry.field).to.equal('compose["web.api"].cpu');
  });

  it('accepts a well-formed compose array', () => {
    expect(() => validateCompose([component(), component({ name: 'api' })])).to.not.throw();
  });
});

describe('documentValidator — scalar fields', () => {
  it('separates a missing, mistyped, non-integer and out-of-range instances', () => {
    expect(entryOf(() => validateInstances(undefined)).code).to.equal(CODES.MISSING_FIELD);
    expect(entryOf(() => validateInstances('3')).code).to.equal(CODES.WRONG_TYPE);

    const fractional = entryOf(() => validateInstances(1.5));
    expect(fractional.code).to.equal(CODES.WRONG_TYPE);
    expect(fractional.meta).to.include({ expected: 'integer' });

    const tooFew = entryOf(() => validateInstances(0));
    expect(tooFew.code).to.equal(CODES.OUT_OF_RANGE);
    expect(tooFew.path).to.deep.equal(['instances']);
    expect(tooFew.meta).to.include({ minimum: 1 });
    expect(tooFew.value).to.equal(0);

    expect(() => validateInstances(3)).to.not.throw();
  });

  it('requires expire to be an integer', () => {
    expect(entryOf(() => validateExpire(undefined)).code).to.equal(CODES.MISSING_FIELD);
    const fractional = entryOf(() => validateExpire(1.5));
    expect(fractional.code).to.equal(CODES.WRONG_TYPE);
    expect(fractional.path).to.deep.equal(['expire']);
    expect(() => validateExpire(22000)).to.not.throw();
  });

  it('requires contacts and geolocation to be arrays', () => {
    const contacts = entryOf(() => validateContactsGeo({ contacts: undefined, geolocation: [] }));
    expect(contacts.code).to.equal(CODES.MISSING_FIELD);
    expect(contacts.path).to.deep.equal(['contacts']);

    const geo = entryOf(() => validateContactsGeo({ contacts: [], geolocation: 'EU' }));
    expect(geo.code).to.equal(CODES.WRONG_TYPE);
    expect(geo.path).to.deep.equal(['geolocation']);
    expect(geo.meta).to.include({ expected: 'array' });
  });

  it('requires nodes to be an array and staticip a boolean', () => {
    const nodes = entryOf(() => validateNodesStaticip({ nodes: 'a', staticip: false }));
    expect(nodes.code).to.equal(CODES.WRONG_TYPE);
    expect(nodes.path).to.deep.equal(['nodes']);

    const staticip = entryOf(() => validateNodesStaticip({ nodes: [], staticip: 'yes' }));
    expect(staticip.code).to.equal(CODES.WRONG_TYPE);
    expect(staticip.path).to.deep.equal(['staticip']);
    expect(staticip.meta).to.include({ expected: 'boolean' });

    expect(() => validateNodesStaticip({ nodes: [], staticip: true })).to.not.throw();
  });
});

describe('documentValidator — semantic and capacity hooks', () => {
  const entry = {
    path: ['compose', 0, 'cpu'], code: CODES.OUT_OF_RANGE, message: 'CPU badly assigned',
  };

  it('passes a clean instance through unchanged', () => {
    const instance = { validateSemantics: () => [], validateCapacity: () => [] };
    expect(assertSemanticValid(instance)).to.equal(instance);
    expect(assertCapacityValid(instance)).to.equal(instance);
  });

  it('surfaces the hook entries verbatim, field materialised by the class', () => {
    const semantic = { validateSemantics: () => [entry] };
    /** @type {unknown} */
    let caught;
    try {
      assertSemanticValid(semantic);
    } catch (err) {
      caught = err;
    }
    assert.instanceOf(caught, ValidationError);
    expect(caught.errors[0]?.path).to.deep.equal(entry.path);
    expect(caught.errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    expect(caught.errors[0]?.field).to.equal('compose[0].cpu');

    const capacity = { validateCapacity: () => [entry] };
    expect(() => assertCapacityValid(capacity)).to.throw(ValidationError);
  });
});

describe('a door is handed something that is not a document', () => {
  // Every legacy door promises a ValidationError for an unacceptable input, and
  // a consumer decides what happened by asking isValidationError(). A raw
  // TypeError answers no, so the submitter reads it as the library faulting
  // rather than their document being invalid.
  //
  // Asserted across all EIGHTEEN doors rather than one: a gap in this is
  // per-door and invisible from any other, and a class has more than one.
  /** @type {LegacyDoors[]} */
  const CLASSES = [
    FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4,
    FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8,
    SealedSpecV8,
  ];
  const NOT_DOCUMENTS = [null, undefined, 'x', 42, true, []];

  for (const SpecClass of CLASSES) {
    for (const door of DOORS) {
      it(`${SpecClass.name}.${door} answers with a ValidationError`, () => {
        for (const input of NOT_DOCUMENTS) {
          /** @type {unknown} */
          let caught;
          // @ts-expect-error a caller in plain JavaScript can pass a value that is not a document
          try { SpecClass[door](input, { chain: Chain.MAIN }); } catch (e) { caught = e; }
          assert.exists(caught, `${SpecClass.name}.${door} accepted ${String(input)}`);
          assert.instanceOf(caught, ValidationError, `${SpecClass.name}.${door} on ${String(input)}: ${caught instanceof Error ? caught.message : String(caught)}`);
          expect(caught.errors[0]?.code).to.equal(CODES.WRONG_TYPE);
        }
      });
    }
  }

  it('does not echo the document back in the rejection', () => {
    // The document is the whole submission: quoting it turns one bad field into
    // a megabyte of error.
    /** @type {unknown} */
    let caught;
    try { assertDocumentObject('x'.repeat(1000)); } catch (e) { caught = e; }
    assert.instanceOf(caught, ValidationError);
    expect(caught.errors[0]).to.not.have.property('value');
  });

  it('accepts a plain object, so the guard is not refusing everything', () => {
    expect(() => assertDocumentObject({})).to.not.throw();
  });
});

describe('an empty compose at every legacy door', () => {
  // validateCompose is shared: the rule is refused
  // identically at both doors of every array-shaped version, and a rule proved
  // on one class is a rule the others can quietly lack.
  //
  // The sealed v8 sentinel IS an empty compose and is not exempted here because
  // it never arrives here - SealedSpecV8 owns both its doors and asserts the
  // sentinel itself, which the control below pins.
  /** @type {Array<LegacyDoors & {specVersion: number}>} */
  const COMPOSE_CLASSES = [
    FluxAppSpecV4, FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8,
  ];

  // Each version knows only the fields it introduced, and the submission doors
  // reject an unknown one before they reach the compose - so the document has
  // to be built per version or every case here fails for the wrong reason.
  /** @param {number} version */
  const wire = (version) => {
    /** @type {import('@runonflux/flux-spec').SpecBlob} */
    const doc = {
      version,
      name: 'nocomponents',
      description: '',
      owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
      compose: [],
      instances: 3,
    };
    if (version >= 5) { doc.contacts = []; doc.geolocation = []; }
    if (version >= 6) doc.expire = 5_000;
    if (version >= 7) { doc.nodes = []; doc.staticip = false; }
    return doc;
  };

  for (const SpecClass of COMPOSE_CLASSES) {
    for (const door of DOORS) {
      it(`${SpecClass.name}.${door} refuses it`, () => {
        /** @type {unknown} */
        let caught;
        try { SpecClass[door](wire(SpecClass.specVersion), { chain: Chain.MAIN }); } catch (e) { caught = e; }
        assert.instanceOf(caught, ValidationError, `${SpecClass.name}.${door} accepted it`);
        expect(caught.errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
        expect(caught.errors[0]?.path).to.deep.equal(['compose']);
      });
    }
  }

  it('leaves the sealed v8 sentinel, which is an empty compose on purpose', () => {
    // The control: every sealed v8 message carries an empty compose, so a rule
    // reaching this door would refuse every enterprise app.
    const sealed = {
      ...wire(8),
      enterprise: Buffer.from('sealed').toString('base64'),
    };
    expect(SealedSpecV8.deserialize(sealed, { chain: Chain.MAIN })).to.be.an.instanceOf(SealedSpecV8);
    expect(SealedSpecV8.fromSubmission(sealed, { chain: Chain.MAIN })).to.be.an.instanceOf(SealedSpecV8);
  });
});

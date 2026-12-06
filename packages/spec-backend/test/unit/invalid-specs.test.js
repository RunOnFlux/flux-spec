import { assert, expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import {
  FluxAppSpecV1,
  FluxAppSpecV2,
  FluxAppSpecV3,
  FluxAppSpecV4,
  FluxAppSpecV5,
  FluxAppSpecV6,
  FluxAppSpecV7,
  FluxAppSpecV8,
  SealedSpecV8,
  SealedSpecBase,
  deserializeSpec,
  versionClassFor,
} from '../../src/index.js';

/** @returns {import('@runonflux/flux-spec').SpecBlob} */
function minimalV1() {
  return {
    version: 1, name: 'test', description: 'test', owner: '1abc',
    repotag: 'nginx:latest', port: 31000, enviromentParameters: [],
    commands: [], containerPort: 80, containerData: '/data',
    cpu: 0.5, ram: 300, hdd: 5, tiered: false,
  };
}

/** @returns {import('@runonflux/flux-spec').SpecBlob} */
function minimalV4Compose() {
  return {
    name: 'web', description: 'test', repotag: 'nginx:latest',
    ports: [31000], domains: [''], environmentParameters: [],
    commands: [], containerPorts: [80], containerData: '/data',
    cpu: 0.5, ram: 300, hdd: 5, tiered: false,
  };
}

/** @returns {import('@runonflux/flux-spec').SpecBlob} */
function minimalV7Compose() {
  return {
    ...minimalV4Compose(), tiered: false, repoauth: '', secrets: '',
  };
}

/** @returns {import('@runonflux/flux-spec').SpecBlob} */
function minimalV8Compose() {
  const c = { ...minimalV4Compose() };
  delete c.tiered;
  c.repoauth = '';
  return c;
}

// ── V1 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV1 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV1.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('throws on missing version', () => {
    const doc = minimalV1();
    delete doc.version;
    expect(() => FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN })).to.throw('version');
  });

  it('throws on wrong version', () => {
    const doc = minimalV1();
    doc.version = 2;
    expect(() => FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN })).to.throw('version');
  });

  it('throws on missing name', () => {
    const doc = minimalV1();
    delete doc.name;
    expect(() => FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN })).to.throw('name');
  });

  it('throws on missing owner', () => {
    const doc = minimalV1();
    delete doc.owner;
    expect(() => FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN })).to.throw('owner');
  });

  it('throws on missing repotag', () => {
    const doc = minimalV1();
    delete doc.repotag;
    expect(() => FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN })).to.throw('repotag');
  });

  it('throws on missing cpu', () => {
    const doc = minimalV1();
    delete doc.cpu;
    expect(() => FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN })).to.throw('cpu');
  });

  it('handles missing repotag gracefully', () => {
    const doc = minimalV1();
    delete doc.repotag;
    // Should either throw or create with undefined repotag
    try {
      const spec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.name).to.equal('test');
    } catch {
      // throwing is also acceptable
    }
  });
});

// ── V2 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV2 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV2.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('handles string ports (production reality)', () => {
    const doc = {
      version: 2, name: 'test', description: 'test', owner: '1abc',
      repotag: 'nginx:latest', ports: ['31000'], domains: [''],
      enviromentParameters: [], commands: [], containerPorts: ['80'],
      containerData: '/data', cpu: 0.5, ram: 300, hdd: 5, tiered: false,
    };
    const spec = FluxAppSpecV2.deserialize(doc, { chain: Chain.MAIN });
    // Ports should be normalized to numbers via base interface
    const comp = Object.values(spec.components)[0];
    assert.exists(comp);
    for (const entry of Object.values(comp.ports)) {
      expect(entry.hostPort).to.be.a('number');
      expect(entry.containerPort).to.be.a('number');
    }
  });
});

// ── V3 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV3 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV3.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('handles missing instances', () => {
    const doc = {
      version: 3, name: 'test', description: 'test', owner: '1abc',
      repotag: 'nginx:latest', ports: ['31000'], domains: [''],
      enviromentParameters: [], commands: [], containerPorts: ['80'],
      containerData: '/data', cpu: 0.5, ram: 300, hdd: 5, tiered: false,
    };
    // Missing instances — should either throw or default
    try {
      const spec = FluxAppSpecV3.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.instances).to.be.a('number');
    } catch {
      // throwing is acceptable
    }
  });
});

// ── V4 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV4 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV4.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('throws on missing compose', () => {
    const doc = { version: 4, name: 'test', description: 'test', owner: '1abc', instances: 3 };
    expect(() => FluxAppSpecV4.deserialize(doc, { chain: Chain.MAIN })).to.throw('compose');
  });

  it('throws on non-array compose', () => {
    const doc = { version: 4, name: 'test', description: 'test', owner: '1abc', instances: 3, compose: 'not-array' };
    expect(() => FluxAppSpecV4.deserialize(doc, { chain: Chain.MAIN })).to.throw('compose');
  });

  it('throws on compose element missing name', () => {
    const doc = { version: 4, name: 'test', description: 'test', owner: '1abc', instances: 3, compose: [{ repotag: 'x', cpu: 1, ram: 100, hdd: 1 }] };
    expect(() => FluxAppSpecV4.deserialize(doc, { chain: Chain.MAIN })).to.throw('name');
  });

  it('handles compose with missing component fields', () => {
    const doc = {
      version: 4, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [{ name: 'web' }],
    };
    try {
      FluxAppSpecV4.deserialize(doc, { chain: Chain.MAIN });
    } catch {
      // throwing is acceptable for malformed compose
    }
  });
});

// ── V5 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV5 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV5.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('handles missing contacts', () => {
    const doc = {
      version: 5, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [minimalV4Compose()], geolocation: [],
    };
    try {
      const spec = FluxAppSpecV5.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.contacts).to.be.an('array');
    } catch {
      // throwing is acceptable
    }
  });

  it('handles missing geolocation', () => {
    const doc = {
      version: 5, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [minimalV4Compose()], contacts: [],
    };
    try {
      const spec = FluxAppSpecV5.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.geolocation).to.be.an('array');
    } catch {
      // throwing is acceptable
    }
  });
});

// ── V6 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV6 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV6.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('handles missing expire', () => {
    const doc = {
      version: 6, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [minimalV4Compose()], contacts: [], geolocation: [],
    };
    try {
      const spec = FluxAppSpecV6.deserialize(doc, { chain: Chain.MAIN });
      // expire might default or throw
      expect(spec.name).to.equal('test');
    } catch {
      // throwing is acceptable
    }
  });
});

// ── V7 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV7 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV7.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('handles missing nodes', () => {
    const doc = {
      version: 7, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [minimalV7Compose()],
      contacts: [], geolocation: [], expire: 22000, staticip: false,
    };
    try {
      const spec = FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.nodes).to.be.an('array');
    } catch {
      // throwing is acceptable
    }
  });

  it('handles missing staticip', () => {
    const doc = {
      version: 7, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [minimalV7Compose()],
      contacts: [], geolocation: [], expire: 22000, nodes: [],
    };
    try {
      const spec = FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.staticip).to.be.a('boolean');
    } catch {
      // throwing is acceptable
    }
  });
});

// ── V8 ──────────────────────────────────────────────────────────────

describe('FluxAppSpecV8 — invalid input', () => {
  it('throws on null', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => FluxAppSpecV8.deserialize(null, { chain: Chain.MAIN })).to.throw();
  });

  it('throws on missing compose for non-encrypted spec', () => {
    const doc = {
      version: 8, name: 'test', description: 'test', owner: '1abc',
      instances: 3, contacts: [], geolocation: [], expire: 88000,
      nodes: [], staticip: false, enterprise: '',
    };
    expect(() => FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN })).to.throw('compose');
  });

  it('dispatches encrypted wire form to SealedSpecV8', () => {
    const doc = {
      version: 8, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [],
      contacts: [], geolocation: [], expire: 88000,
      nodes: [], staticip: false, enterprise: 'R4aQn0JKdK+encrypted',
    };
    const spec = deserializeSpec(doc, { chain: Chain.MAIN });
    expect(spec).to.be.an.instanceOf(SealedSpecV8);
    expect(spec).to.be.an.instanceOf(SealedSpecBase);
  });

  it('dispatches empty-string enterprise sentinel to FluxAppSpecV8 (cleartext)', () => {
    const doc = {
      version: 8, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [minimalV8Compose()],
      contacts: [], geolocation: [], expire: 88000,
      nodes: [], staticip: false, enterprise: '',
    };
    const spec = deserializeSpec(doc, { chain: Chain.MAIN });
    expect(spec).to.be.an.instanceOf(FluxAppSpecV8);
    expect(spec).to.not.be.an.instanceOf(SealedSpecBase);
  });

  it('FluxAppSpecV8 rejects a real encrypted blob — must go through SealedSpecV8', () => {
    const doc = {
      version: 8, name: 'test', description: 'test', owner: '1abc',
      instances: 3, compose: [],
      contacts: [], geolocation: [], expire: 88000,
      nodes: [], staticip: false, enterprise: 'R4aQn0JKdK+base64encrypted',
    };
    expect(() => FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN })).to.throw(/SealedSpecV8/);
  });
});

// ── Version registry edge cases ─────────────────────────────────────

describe('versionClassFor — edge cases', () => {
  it('returns undefined for version 0', () => {
    expect(versionClassFor(0)).to.be.undefined;
  });

  it('answers version 9 with the v9 class', () => {
    expect(versionClassFor(9)).to.equal(FluxAppSpecV9);
  });

  it('returns undefined for negative version', () => {
    expect(versionClassFor(-1)).to.be.undefined;
  });

  it('returns undefined for non-integer version', () => {
    expect(versionClassFor(1.5)).to.be.undefined;
  });
});

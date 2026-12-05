import { expect } from 'chai';
import { Chain, FluxAppSpecV9, ValidationPurpose } from '@runonflux/flux-spec';
import { fitResources } from '../../src/index.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';

const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';

/** @param {{cpu: unknown, ram: unknown, hdd: unknown}} resources */
const v8Doc = (resources) => ({
  version: 8,
  name: 'myapp',
  description: 'fixture',
  owner: OWNER,
  compose: [{
    name: 'web',
    description: 'web',
    repotag: 'nginx:1.27',
    ports: [31000],
    domains: [''],
    environmentParameters: [],
    commands: [],
    containerPorts: [80],
    containerData: '/data',
    repoauth: '',
    ...resources,
  }],
  instances: 3,
  contacts: [],
  geolocation: [],
  expire: 88000,
  nodes: [],
  staticip: false,
  enterprise: '',
});

/** @param {{cpu: unknown, ram: unknown, hdd: unknown}} resources */
const v3Doc = (resources) => ({
  version: 3,
  name: 'oldapp',
  description: 'fixture',
  owner: OWNER,
  repotag: 'nginx:1.27',
  ports: [31001],
  domains: [''],
  enviromentParameters: [],
  commands: [],
  containerPorts: [80],
  containerData: '/data',
  instances: 3,
  ...resources,
});

/** @param {{cpu: number, memory: number, sizeGb: number}} resources */
const v9Doc = ({ cpu, memory, sizeGb }) => ({
  version: 9,
  name: 'myapp',
  description: 'fixture',
  owner: OWNER,
  instances: 3,
  ttl: 2_592_000,
  contacts: { email: ['test@example.com'] },
  components: {
    web: {
      name: 'web',
      image: 'nginx:1.27',
      cpu,
      memory,
      persistentStorage: { sizeGb, mounts: {} },
      ports: { tcp_80: { containerPort: 80, hostPort: 31_000, protocol: 'tcp' } },
    },
  },
});

const chain = Chain.MAIN;
/**
 * @param {{fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context: import('@runonflux/flux-spec').ValidationContext): unknown}} Class
 * @param {import('@runonflux/flux-spec').SpecBlob} doc
 */
const registers = (Class, doc) => Class.fromSubmission(doc, { purpose: ValidationPurpose.REGISTRATION, chain });

describe('fitResources', () => {
  describe('a v4-v8 component', () => {
    it('raises a value below the floor or more precise than v8 states, to the nearest one it accepts', () => {
      const { doc, changes } = fitResources(v8Doc({ cpu: 0.05, ram: 134.2, hdd: 0.5 }));
      expect(changes).to.deep.equal([
        { component: 'web', resource: 'cpu', from: 0.05, to: 0.1 },
        { component: 'web', resource: 'memory', from: 134.2, to: 135 },
        { component: 'web', resource: 'persistentStorage', from: 0.5, to: 1 },
      ]);
      expect(() => registers(FluxAppSpecV8, doc)).to.not.throw();
    });

    it('rounds cpu up to a thousandth of a core and holds it to no step', () => {
      const { changes } = fitResources(v8Doc({ cpu: 0.2501, ram: 250, hdd: 5 }));
      expect(changes).to.deep.equal([{ component: 'web', resource: 'cpu', from: 0.2501, to: 0.251 }]);
    });

    it('leaves a value it accepts, and one above the maximum, as it is', () => {
      const asked = v8Doc({ cpu: 0.55, ram: 250, hdd: 99999 });
      const { doc, changes } = fitResources(asked);
      expect(changes).to.deep.equal([]);
      expect(doc).to.deep.equal(asked);
    });
  });

  describe('a v1-v3 document', () => {
    it('raises each value onto its version\'s step as well', () => {
      const { doc, changes } = fitResources(v3Doc({ cpu: 0.15, ram: 150, hdd: 1.5 }));
      expect(changes).to.deep.equal([
        { component: 'oldapp', resource: 'cpu', from: 0.15, to: 0.2 },
        { component: 'oldapp', resource: 'memory', from: 150, to: 200 },
        { component: 'oldapp', resource: 'persistentStorage', from: 1.5, to: 2 },
      ]);
      expect(() => registers(FluxAppSpecV3, doc)).to.not.throw();
    });
  });

  describe('a v9 component', () => {
    it('raises cpu, memory and persistent storage to the nearest values v9 accepts', () => {
      const { doc, changes } = fitResources(v9Doc({ cpu: 0.0505, memory: 134.2, sizeGb: 2.5 }));
      expect(changes).to.deep.equal([
        { component: 'web', resource: 'cpu', from: 0.0505, to: 0.1 },
        { component: 'web', resource: 'memory', from: 134.2, to: 135 },
        { component: 'web', resource: 'persistentStorage', from: 2.5, to: 3 },
      ]);
      expect(() => registers(FluxAppSpecV9, doc)).to.not.throw();
    });

    it('rounds cpu up to a thousandth of a core', () => {
      const { changes } = fitResources(v9Doc({ cpu: 0.2501, memory: 1000, sizeGb: 10 }));
      expect(changes).to.deep.equal([{ component: 'web', resource: 'cpu', from: 0.2501, to: 0.251 }]);
    });
  });

  it('never lowers a value stated past the precision it is measured in', () => {
    const { changes } = fitResources(v8Doc({ cpu: 1, ram: 134.0000000001, hdd: 5 }));
    expect(changes).to.deep.equal([{ component: 'web', resource: 'memory', from: 134.0000000001, to: 135 }]);
  });

  it('leaves a value that is not a number for validation to report', () => {
    const { changes } = fitResources(v8Doc({ cpu: '1', ram: 250, hdd: 5 }));
    expect(changes).to.deep.equal([]);
  });

  it('does not modify the document it is given', () => {
    const asked = v8Doc({ cpu: 0.05, ram: 134.2, hdd: 0.5 });
    const before = structuredClone(asked);
    fitResources(asked);
    expect(asked).to.deep.equal(before);
  });

  it('refuses a version it has no layout for', () => {
    expect(() => fitResources({ version: 99 })).to.throw(/no resource layout for version 99/);
  });
});

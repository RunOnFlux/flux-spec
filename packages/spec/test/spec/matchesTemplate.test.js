import { expect } from 'chai';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { Chain } from '../../src/Chain.js';

// ── Helpers ──────────────────────────────────────────────────────────────

function baseSpec(overrides = {}) {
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
        env: { NODE_ENV: 'production', USER: 'default' },
      },
    },
    ...overrides,
  };
}

function makeTemplate(overrides = {}) {
  return FluxAppSpecV9.fromSubmission(baseSpec(overrides), { chain: Chain.MAIN });
}

function makeDeployed(overrides = {}) {
  return FluxAppSpecV9.fromSubmission(baseSpec(overrides), { chain: Chain.MAIN });
}

// A web component carrying the given mounts.
/** @param {Record<string, import('../../src/v9Types.js').MountWire>} mounts */
function withMounts(mounts) {
  return {
    components: {
      web: { ...baseSpec().components.web, persistentStorage: { sizeGb: 10, mounts } },
    },
  };
}
const APP = { source: 'app', destination: '/etc/app' };
const APP_D = { source: 'appd', destination: '/etc/app.d' };
const MOUNTS = 'components.web.persistentStorage.mounts';

// ── Tests ─────────────────────────────────────────────────────────────────

describe('FluxAppSpecV9.matchesTemplate()', () => {
  it('matches when specs are identical', () => {
    const template = makeTemplate();
    const deployed = makeDeployed();
    const result = deployed.matchesTemplate(template, []);
    expect(result.matches).to.be.true;
    expect(result.mismatches).to.have.lengthOf(0);
  });

  it('matches when only a userConfigurable field differs (top-level)', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({ instances: 5 });
    const result = deployed.matchesTemplate(template, ['instances']);
    expect(result.matches).to.be.true;
  });

  it('does not match when non-configurable top-level field differs', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({ instances: 5 });
    const result = deployed.matchesTemplate(template, []);
    expect(result.matches).to.be.false;
    expect(result.mismatches).to.include('instances');
  });

  it('matches when only a wildcard configurable env var differs', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      components: {
        web: {
          ...baseSpec().components.web,
          env: { NODE_ENV: 'production', USER: 'customuser' },
        },
      },
    });
    const result = deployed.matchesTemplate(template, ['components.*.env.USER']);
    expect(result.matches).to.be.true;
  });

  it('does not match when non-configurable env var differs', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      components: {
        web: {
          ...baseSpec().components.web,
          env: { NODE_ENV: 'development', USER: 'default' },
        },
      },
    });
    const result = deployed.matchesTemplate(template, ['components.*.env.USER']);
    expect(result.matches).to.be.false;
    expect(result.mismatches.some((m) => m.includes('NODE_ENV'))).to.be.true;
  });

  it('matches when specific component env var is configurable', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      components: {
        web: {
          ...baseSpec().components.web,
          env: { NODE_ENV: 'production', USER: 'other' },
        },
      },
    });
    const result = deployed.matchesTemplate(template, ['components.web.env.USER']);
    expect(result.matches).to.be.true;
  });

  it('does not match when image differs', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      components: {
        web: {
          ...baseSpec().components.web,
          image: 'nginx:1.25',
        },
      },
    });
    const result = deployed.matchesTemplate(template, ['components.*.env.USER']);
    expect(result.matches).to.be.false;
    expect(result.mismatches.some((m) => m.includes('image'))).to.be.true;
  });

  it('ignores ttl difference (always ignored)', () => {
    const template = makeTemplate({ ttl: 2592000 });
    const deployed = makeDeployed({ ttl: 86400 });
    const result = deployed.matchesTemplate(template, []);
    expect(result.matches).to.be.true;
  });

  it('ignores name difference (always ignored)', () => {
    const template = makeTemplate({ name: 'template-app' });
    const deployed = makeDeployed({ name: 'user-app' });
    const result = deployed.matchesTemplate(template, []);
    expect(result.matches).to.be.true;
  });

  it('does not match when component set differs', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      components: {
        web: baseSpec().components.web,
        db: {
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
        },
      },
    });
    const result = deployed.matchesTemplate(template, []);
    expect(result.matches).to.be.false;
    expect(result.mismatches).to.include('components');
  });

  it('matches with multiple configurable fields', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      instances: 5,
      components: {
        web: {
          ...baseSpec().components.web,
          env: { NODE_ENV: 'production', USER: 'custom' },
        },
      },
    });
    const result = deployed.matchesTemplate(template, [
      'instances',
      'components.*.env.USER',
    ]);
    expect(result.matches).to.be.true;
  });

  it('does not let a changeable mount cover a sibling whose destination extends its own', () => {
    const template = makeTemplate(withMounts({ '/etc/app': APP, '/etc/app.d': APP_D }));
    const deployed = makeDeployed(withMounts({ '/etc/app': APP, '/etc/app.d': { ...APP_D, source: 'elsewhere' } }));
    const result = deployed.matchesTemplate(template, [`${MOUNTS}./etc/app`]);
    expect(result.matches).to.be.false;
    expect(result.mismatches).to.deep.equal(['components.web.persistentStorage.mounts["/etc/app.d"].source']);
  });

  it('lets the changeable mount itself change', () => {
    const template = makeTemplate(withMounts({ '/etc/app': APP, '/etc/app.d': APP_D }));
    const deployed = makeDeployed(withMounts({ '/etc/app': { ...APP, source: 'elsewhere' }, '/etc/app.d': APP_D }));
    const result = deployed.matchesTemplate(template, [`${MOUNTS}./etc/app`]);
    expect(result.matches).to.be.true;
  });

  it('names a mount whose destination contains a dot as one segment', () => {
    const template = makeTemplate(withMounts({ '/etc/app': APP, '/etc/app.d': APP_D }));
    const deployed = makeDeployed(withMounts({ '/etc/app': APP, '/etc/app.d': { ...APP_D, source: 'elsewhere' } }));
    const result = deployed.matchesTemplate(template, [`${MOUNTS}./etc/app.d`]);
    expect(result.matches).to.be.true;
  });

  it('resolves a mount only the deployed spec carries', () => {
    const template = makeTemplate(withMounts({ '/etc/app': APP }));
    const deployed = makeDeployed(withMounts({ '/etc/app': APP, '/etc/app.d': APP_D }));
    expect(deployed.matchesTemplate(template, [`${MOUNTS}./etc/app.d`]).matches).to.be.true;
    const result = deployed.matchesTemplate(template, [`${MOUNTS}./etc/app`]);
    expect(result.matches).to.be.false;
    expect(result.mismatches).to.deep.equal(['components.web.persistentStorage.mounts["/etc/app.d"]']);
  });

  it('skips a field under a top-level key', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({ placement: { geoAllow: [{ continent: 'EU' }] } });
    expect(deployed.matchesTemplate(template, ['placement.geoAllow']).matches).to.be.true;
    const result = deployed.matchesTemplate(template, []);
    expect(result.matches).to.be.false;
    expect(result.mismatches).to.deep.equal(['placement.geoAllow']);
  });

  it('reports an entry that can name nothing, and does not match', () => {
    const template = makeTemplate();
    const deployed = makeDeployed();
    for (const entry of ['plaecment.geoAllow', 'components.db.env.USER']) {
      const result = deployed.matchesTemplate(template, [entry]);
      expect(result.matches, entry).to.be.false;
      expect(result.mismatches, entry).to.deep.equal([]);
      expect(result.unresolved, entry).to.deep.equal([entry]);
    }
    expect(deployed.matchesTemplate(template, ['components.*.env.USER', 'instances']).unresolved).to.deep.equal([]);
  });

  it('skips entire env object when configurable path covers parent', () => {
    const template = makeTemplate();
    const deployed = makeDeployed({
      components: {
        web: {
          ...baseSpec().components.web,
          env: { TOTALLY: 'different', STUFF: 'here' },
        },
      },
    });
    const result = deployed.matchesTemplate(template, ['components.*.env']);
    expect(result.matches).to.be.true;
  });
});

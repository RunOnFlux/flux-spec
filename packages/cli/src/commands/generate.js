import { FluxAppSpecV9, isValidSigningIdentity } from '@runonflux/flux-spec';
import { CliError } from '../errors.js';

function randomName() {
  const adjectives = ['swift', 'bold', 'calm', 'dark', 'keen', 'vast', 'warm', 'pure', 'slim', 'tall'];
  const nouns = ['falcon', 'harbor', 'beacon', 'nexus', 'prism', 'vertex', 'cipher', 'atlas', 'pulse', 'orbit'];
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  const num = Math.floor(Math.random() * 900) + 100;
  return `${adj}${noun}${num}`;
}

function randomDesc() {
  const descs = [
    'A decentralized application running on the Flux network',
    'Cloud-native service deployed across Flux nodes',
    'Distributed backend service with persistent storage',
    'High-availability web application on Flux',
    'Scalable microservice with load balancing',
  ];
  return descs[Math.floor(Math.random() * descs.length)];
}

/**
 * Emit a synthetic v9 spec at one of three levels of detail.
 *
 * @param {object} opts
 * @param {string} opts.owner - the address that will sign the spec; required, as
 *   nothing else can say whose app it is
 * @param {string} [opts.profile] - minimal, typical or full
 * @param {boolean} [opts.canonical] - emit the canonical form, defaults filled
 * @param {import('@runonflux/flux-spec').Chain} opts.chain - the network the spec is built for
 * @param {import('../output.js').Writer} w
 */
export function generateSpec(opts, w) {
  const profile = opts.profile || 'minimal';
  const name = randomName();
  const description = randomDesc();
  const { owner } = opts;
  if (!owner) throw new CliError('--owner is required: the address that will sign the spec');
  if (!isValidSigningIdentity(owner)) throw new CliError(`--owner "${owner}" is not a Flux signing identity`);

  let spec;

  if (profile === 'minimal') {
    spec = {
      version: 9,
      name,
      description,
      owner,
      instances: 3,
      ttl: 2592000,
      components: {
        web: {
          name: 'web',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
          },
          ports: {
            http: { containerPort: 80, hostPort: 31000 + Math.floor(Math.random() * 4000) },
          },
        },
      },
      contacts: { email: ['admin@example.com'] },
    };
  } else if (profile === 'typical') {
    const httpPort = 31000 + Math.floor(Math.random() * 4000);
    spec = {
      version: 9,
      name,
      description,
      owner,
      instances: 3,
      ttl: 2592000,
      components: {
        web: {
          name: 'web',
          description: 'Web frontend',
          image: 'myapp/web:latest',
          cpu: 1.0,
          memory: 500,
          rootFsGb: 3,
          persistentStorage: {
            sizeGb: 10,
            mounts: {
              '/app/data': { source: 'data', destination: '/app/data' },
              '/var/log': { source: 'logs', destination: '/var/log' },
            },
          },
          ports: {
            http: { containerPort: 8080, hostPort: httpPort },
          },
          loadBalancing: {
            http: {
              provider: 'haproxy',
              mode: 'http',
              customDomains: [`${name}.example.com`],
              managedCertificates: true,
            },
          },
          env: {
            NODE_ENV: 'production',
            LOG_LEVEL: 'info',
          },
          cmd: ['node', 'server.js'],
          livenessProbe: {
            cmd: ['curl', '-f', 'http://localhost:8080/health'],
            interval: 30,
            timeout: 5,
            retries: 3,
            startPeriod: 10,
          },
        },
      },
      contacts: {
        email: ['admin@example.com'],
      },
    };
  } else if (profile === 'full') {
    const httpPort = 31000 + Math.floor(Math.random() * 4000);
    const dbPort = 35000 + Math.floor(Math.random() * 4000);
    spec = {
      version: 9,
      name,
      description,
      owner,
      instances: 5,
      ttl: 7776000,
      placement: {
        staticIp: true,
        dataCenter: true,
        geoAllow: [{ continent: 'EU' }, { continent: 'NA' }],
      },
      components: {
        db: {
          name: 'db',
          description: 'PostgreSQL database',
          image: 'postgres:16-alpine',
          cpu: 2.0,
          memory: 2000,
          swapGb: 2,
          rootFsGb: 5,
          persistentStorage: {
            sizeGb: 50,
            mounts: {
              '/var/lib/postgresql/data': { source: 'pgdata', destination: '/var/lib/postgresql/data' },
              '/backups': { source: 'db-backups', destination: '/backups' },
            },
            sync: { mode: 'activeStandby' },
          },
          ports: {
            tcp_5432: { containerPort: 5432, hostPort: dbPort },
          },
          env: {
            POSTGRES_DB: 'app',
            POSTGRES_USER: 'app',
          },
          livenessProbe: {
            cmd: ['pg_isready', '-U', 'app'],
            interval: 10,
            timeout: 5,
            retries: 3,
            startPeriod: 30,
          },
          shutdown: {
            gracefulTimeout: 30,
          },
        },
        api: {
          name: 'api',
          description: 'API server',
          image: 'myapp/api:latest',
          cpu: 1.0,
          memory: 1000,
          rootFsGb: 3,
          persistentStorage: {
            sizeGb: 10,
            mounts: {
              '/app/uploads': { source: 'uploads', destination: '/app/uploads' },
            },
            crossComponentMounts: {
              '/db-backups': { sourceComponent: 'db', source: 'db-backups', destination: '/db-backups' },
            },
          },
          ports: {
            http: { containerPort: 3000, hostPort: httpPort },
          },
          loadBalancing: {
            http: {
              provider: 'haproxy',
              mode: 'http',
              customDomains: [`api.${name}.example.com`],
              managedCertificates: true,
              balancing: 'leastconn',
              healthCheck: { path: '/api/health' },
              retries: { count: 3, retryOn: ['conn-failure', 'empty-response'] },
              drain: { timeout: 180 },
            },
          },
          env: {
            DATABASE_URL: 'postgresql://app@db:5432/app',
            NODE_ENV: 'production',
          },
          cmd: ['node', 'index.js'],
          preStop: {
            type: 'exec',
            cmd: ['/bin/sh', '-c', 'curl -fsS http://localhost:3000/internal/drain || true'],
            timeout: 30,
          },
          // `db` is active-standby, so it runs on the elected node only — and this
          // dependency is what places `api` there with it, rather than spreading it
          // across nodes that hold no database. That co-location is also what makes the
          // plain `db:5432` in DATABASE_URL resolve: the two always share a node.
          dependsOn: {
            db: { condition: 'healthy' },
          },
        },
        web: {
          name: 'web',
          description: 'Frontend SPA',
          image: 'myapp/web:latest',
          cpu: 0.5,
          memory: 500,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/app/cache': { source: 'cache', destination: '/app/cache' } },
          },
          ports: {
            http: { containerPort: 80, hostPort: httpPort + 1 },
          },
          loadBalancing: {
            http: {
              provider: 'haproxy',
              mode: 'http',
              customDomains: [`${name}.example.com`],
              managedCertificates: true,
              stickySessions: { cookieName: 'APPSRV', maxIdle: '30m', maxLife: '8h' },
            },
          },
          dependsOn: {
            api: { condition: 'started' },
          },
        },
      },
      contacts: {
        email: ['ops@example.com', 'admin@example.com'],
      },
    };
  } else {
    throw new CliError(`Unknown profile: ${profile}. Use: minimal, typical, full`);
  }

  if (opts.canonical) {
    const canonical = FluxAppSpecV9.fromSubmission(spec, { chain: opts.chain });
    w.json(canonical.toCanonical());
  } else {
    w.json(spec);
  }
}

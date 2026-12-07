import { expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { DeploymentSpec } from '../../src/domain/DeploymentSpec.js';
import { present } from './helpers/spec-test-helpers.js';

const APPS_FOLDER = '/dat/var/lib/fluxos/flux-apps';

/** @param {Record<string, unknown>} mounts */
function specWith(mounts) {
  // contentRef and contentSlot only work on the encrypted path, so the
  // encryption-forcing rules refuse them unless the envelope is stated.
  return FluxAppSpecV9.fromPrivateSubmission({
    version: 9,
    name: 'myapp',
    description: 'test',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['t@e.com'] },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 10, mounts },
        ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
      },
    },
  }, { chain: Chain.MAIN });
}

describe('DeploymentComponent content-blob view', () => {
  it('pre-materializes contentRef mounts as { source, hash }', () => {
    const hash = `sha256:${'a'.repeat(64)}`;
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/etc/app/config': {
        source: 'config', destination: '/etc/app/config', type: 'file', contentRef: { hash },
      },
      '/var/log': { source: 'logs', destination: '/var/log' },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));

    expect(web.hasContentBlobs()).to.equal(true);
    expect(web.contentBlobMounts()).to.deep.equal([
      { source: `${APPS_FOLDER}/web_myapp/config`, hash },
    ]);
  });

  it('is empty when no mount has a contentRef', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/var/log': { source: 'logs', destination: '/var/log' },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));

    expect(web.hasContentBlobs()).to.equal(false);
    expect(web.contentBlobMounts()).to.deep.equal([]);
  });
});

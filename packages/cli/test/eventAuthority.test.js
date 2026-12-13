import { expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9, buildSignaturePayloadV2, Chain } from '@runonflux/flux-spec';
import { computeMessageHashV2 } from '@runonflux/flux-spec-backend';
import { TestNodeKey } from '@runonflux/flux-spec-backend/testing';
import { runCli, runCliJson } from './helpers/runCli.js';
import { fixtureFile } from './helpers/callHandler.js';

const require = createRequire(import.meta.url);

const SUBMISSION = {
  version: 9,
  name: 'testapp',
  description: 'A test application',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['test@example.com'] },
  components: {
    web: {
      name: 'web',
      description: 'Web frontend',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
    },
  },
};

/** A v9 event file the way an owner's wallet produces one, signed by `signer`. */
async function eventFile({ type = 'fluxappupdate', owner, signer }) {
  const extend = type === 'fluxappregister';
  const spec = FluxAppSpecV9.fromSubmission({ ...SUBMISSION, owner }, { chain: Chain.MAIN });
  const contentHash = spec.contentHash();
  const timestamp = 1_751_628_709_048;
  const signature = await signer.sign(buildSignaturePayloadV2(type, 2, contentHash, timestamp, extend));
  return fixtureFile({
    type,
    version: 2,
    appSpecifications: spec.serialize(),
    contentHash,
    timestamp,
    extend,
    signature,
    hash: computeMessageHashV2(type, 2, contentHash, timestamp, extend, signature),
  }, 'event.json');
}

describe('event verify: who may sign', () => {
  const owner = TestNodeKey.generate();
  const attacker = TestNodeKey.generate();

  const verify = async (file, ...args) => await runCliJson(['event', 'verify', file, ...args, '--json']);

  it('verifies a registration by the owner its spec names', async () => {
    const { status, json } = await verify(await eventFile({ type: 'fluxappregister', owner: owner.address, signer: owner }));
    expect(status).to.equal(0);
    expect(json.signature.signer).to.equal(owner.address);
  });

  it('verifies an update by the owner on record', async () => {
    const { status, json } = await verify(
      await eventFile({ owner: owner.address, signer: owner }), '--previous-owner', owner.address, '--height', '100',
    );
    expect(status).to.equal(0);
    expect(json.signature.authority).to.deep.equal([owner.address]);
  });

  // The takeover: an update naming its signer as owner, genuinely signed by it.
  it('fails an update that names its own signer as owner, against the owner on record', async () => {
    const { status, json } = await verify(
      await eventFile({ owner: attacker.address, signer: attacker }), '--previous-owner', owner.address, '--height', '100',
    );
    expect(status).to.equal(1);
    expect(json.signature.valid).to.equal(false);
    expect(json.signature.authority).to.deep.equal([owner.address]);
  });

  it('will not judge an update without the owner on record', async () => {
    const { status, json } = await verify(await eventFile({ owner: attacker.address, signer: attacker }));
    expect(status).to.equal(1);
    expect(json.signature).to.deep.equal({ valid: false, signer: null, authority: 'unchecked' });
  });

  it('will not judge an unconfirmed update without the height it is judged at', async () => {
    const file = await eventFile({ owner: owner.address, signer: owner });
    const { status, json } = await verify(file, '--previous-owner', owner.address);
    expect(status).to.equal(1);
    expect(json.signature).to.deep.equal({ valid: false, signer: null, authority: 'unchecked' });
    expect((await runCli(['event', 'verify', file, '--previous-owner', owner.address])).stdout).to.contain('--height');
  });

  it('says why in the text view', async () => {
    const run = await runCli(['event', 'verify', await eventFile({ owner: owner.address, signer: owner })]);
    expect(run.status).to.equal(1);
    expect(run.stdout).to.contain('pass --previous-owner');
  });

  // A mined update, as the network accepted it.
  it('verifies a real on-chain update against its owner on record, and only with it', async () => {
    const mined = require('../../spec/test/fixtures/production-messages.json').v3
      .find((m) => m.type === 'fluxappupdate');
    const file = fixtureFile(mined, 'mined.json');
    const onRecord = mined.appSpecifications.owner;
    expect((await verify(file, '--previous-owner', onRecord)).status).to.equal(0);
    expect((await verify(file)).status).to.equal(1);
    expect((await verify(file, '--previous-owner', attacker.address)).status).to.equal(1);
  });
});

describe('event inspect: who may sign', () => {
  const owner = TestNodeKey.generate();

  it('reports an update\'s signature as unchecked without the owner on record, and exits 0', async () => {
    const { status, json } = await runCliJson(['event', 'inspect', await eventFile({ owner: owner.address, signer: owner }), '--json']);
    expect(status).to.equal(0);
    expect(json.signature.authority).to.equal('unchecked');
    expect(json.signature.valid).to.equal(false);
  });

  it('checks it against the owner on record when given', async () => {
    const { json } = await runCliJson([
      'event', 'inspect', await eventFile({ owner: owner.address, signer: owner }), '--previous-owner', owner.address, '--height', '100', '--json',
    ]);
    expect(json.signature.valid).to.equal(true);
  });
});

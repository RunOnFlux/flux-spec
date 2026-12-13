import { expect } from 'chai';
import { createRequire } from 'node:module';
import { runCli, runCliJson } from './helpers/runCli.js';
import { fixtureFile } from './helpers/callHandler.js';

const require = createRequire(import.meta.url);
const legacy = require('../../spec/test/fixtures/production-specs.json');

// A legacy spec's term is a count of blocks, and a block is a different length
// on each chain: the same document converts to a different ttl on each.
describe('--chain', () => {
  const v8 = legacy.v8.find((s) => !s.enterprise && s.expire);
  const file = fixtureFile(v8);
  const convertAt = async (chainArgs) => await runCliJson([...chainArgs, 'spec', 'convert', '--json', '--height', '1700000', file]);

  it('reads heights on mainnet when no chain is named', async () => {
    const { status, json } = await convertAt([]);
    expect(status).to.equal(0);
    expect(json.spec.ttl).to.equal(v8.expire * 120);
    expect((await convertAt(['--chain', 'main'])).json.spec.ttl).to.equal(v8.expire * 120);
  });

  it('reads them on the chain named', async () => {
    const { status, json } = await convertAt(['--chain', 'labnet']);
    expect(status).to.equal(0);
    expect(json.spec.ttl).to.equal(v8.expire * 30);
  });

  it('refuses a chain it has no parameters for, naming the ones it has', async () => {
    const { status, stderr } = await runCli(['--chain', 'test', 'spec', 'convert', '--height', '1700000', file]);
    expect(status).to.not.equal(0);
    expect(stderr).to.match(/no parameters for chain "test" \(known: main, labnet, harness\)/);
  });
});

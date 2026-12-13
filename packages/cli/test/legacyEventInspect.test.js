import { expect } from 'chai';
import { createRequire } from 'module';
import { runCliJson } from './helpers/runCli.js';
import { fixtureFile } from './helpers/callHandler.js';

const require = createRequire(import.meta.url);
const messages = require('../../spec/test/fixtures/production-messages.json');

describe('event inspect: a v1-v8 message, confirmed or in the pool', () => {
  const onChain = messages.v8[0];
  const inspect = async (message) => await runCliJson(['event', 'inspect', fixtureFile(message, 'event.json'), '--json']);

  it('a confirmed message shows the chain facts of its payment', async () => {
    const { status, json } = await inspect(onChain);
    expect(status).to.equal(0);
    expect(json.height).to.equal(onChain.height);
    expect(json.txid).to.equal(onChain.txid);
    expect(json.valueSat).to.equal(onChain.valueSat);
    expect(json.hash.valid).to.equal(true);
  });

  it('a message in the pool has none', async () => {
    const { txid, height, valueSat, ...signed } = onChain;
    const { status, json } = await inspect(signed);
    expect(status).to.equal(0);
    expect(json.height).to.equal(undefined);
    expect(json.txid).to.equal(null);
    expect(json.valueSat).to.equal(null);
    expect(json.hash.valid).to.equal(true);
  });
});

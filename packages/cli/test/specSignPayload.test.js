import { expect } from 'chai';
import { createRequire } from 'module';
import { fixtureFile } from './helpers/callHandler.js';
import { runCli, runCliJson } from './helpers/runCli.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');

const TIMESTAMP = '1750000000000';

// The extend flag is the last character of the signed payload — `1` or `0` — so it
// is committed to by the signature and cannot be changed after the wallet has signed.
//
// `spec compare` tells an operator to use `extend: false` whenever the TTL has not
// increased, so `sign-payload` must accept `--no-extend` for an update.
//
// Spawned rather than called in process: what is tested is commander's option
// declaration, which a direct call bypasses.
describe('spec sign-payload can say what spec compare tells it to say', () => {
  const spec = fixtureFile(v9.allOptionalFields);

  it('signs extend false for an update when asked', async () => {
    const { status, json } = await runCliJson([
      'spec', 'sign-payload', spec,
      '--type', 'fluxappupdate', '--timestamp', TIMESTAMP, '--no-extend', '--json',
    ]);
    expect(status).to.equal(0);
    expect(json.extend, 'the flag the operator asked for').to.equal(false);
    expect(json.payload.endsWith('0'), `payload ${json.payload}`).to.equal(true);
  });

  it('still signs extend true for an update by default', async () => {
    const { status, json } = await runCliJson([
      'spec', 'sign-payload', spec,
      '--type', 'fluxappupdate', '--timestamp', TIMESTAMP, '--json',
    ]);
    expect(status).to.equal(0);
    expect(json.extend).to.equal(true);
    expect(json.payload.endsWith('1')).to.equal(true);
  });

  it('produces two different payloads, so the flag is signed and not decoration', async () => {
    const withExtend = (await runCliJson([
      'spec', 'sign-payload', spec,
      '--type', 'fluxappupdate', '--timestamp', TIMESTAMP, '--json',
    ])).json.payload;
    const without = (await runCliJson([
      'spec', 'sign-payload', spec,
      '--type', 'fluxappupdate', '--timestamp', TIMESTAMP, '--no-extend', '--json',
    ])).json.payload;
    expect(without).to.not.equal(withExtend);
  });

  it('refuses --no-extend on a registration rather than quietly signing true', async () => {
    // A registration always pays for its initial term, so there is no false to sign.
    // Ignoring the flag would be the same fault the other way round: a payload that
    // is not the one the operator asked for.
    const { status, stderr } = await runCli([
      'spec', 'sign-payload', spec,
      '--type', 'fluxappregister', '--timestamp', TIMESTAMP, '--no-extend',
    ]);
    expect(status).to.not.equal(0);
    expect(stderr).to.match(/registration/i);
  });
});

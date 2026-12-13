import { expect } from 'chai';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runCli } from './helpers/runCli.js';

// The committed launch config, addressed from this test rather than from the
// caller's directory.
const BASE = fileURLToPath(
  new URL('../../spec-policy/config/bootstrap.json', import.meta.url),
);

/** The committed config with real fluxids supplied, written to a temp file. */
function withMembership(fluxids = ['1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm']) {
  const cfg = JSON.parse(readFileSync(BASE, 'utf8'));
  for (const g of cfg.groups) {
    if (Array.isArray(g.fluxids)) g.fluxids = fluxids;
  }
  const path = join(mkdtempSync(join(tmpdir(), 'flux-spec-plan-')), 'bootstrap.json');
  writeFileSync(path, JSON.stringify(cfg));
  return path;
}

// Four members is 92 bytes of membership message, past the 80 the network
// relays. Synthetic identities: valid base58check over made-up hashes.
const FOUR_MEMBERS = [
  '15Q2SgiXFUy8CVSbJbkkNe45pa9i1poJfU',
  '18nRwfozErxUY7PSi1JSMiWRdn563noSog',
  '1CAqSeuTEEwpsjLJ7Qq2cRW8fvcPbasmZa',
  '1FZEwdzvDcwBDE67mcPx9qo2FpmofomYxK',
];

// The committed config is deliberately unusable as it stands: its group's fluxid list
// is empty, so nobody can broadcast the checked-in file without first deciding who the
// grants go to. bootstrap-schema.json is what holds that, and `encode-config` asks it.
//
// `broadcast-plan` must refuse it too: an empty fluxid list produces no membership
// message, so a plan from it would publish a group with grants and no members.
describe('policy broadcast-plan validates the config it plans', () => {
  it('refuses the committed launch config while its membership is empty', async () => {
    const { status, stderr } = await runCli(['policy', 'broadcast-plan', BASE]);
    expect(status, 'a plan for an invalid config is not a plan').to.not.equal(0);
    expect(`${stderr}`).to.contain('fluxids');
  });

  it('agrees with encode-config on the same file', async () => {
    // Two commands reading one document must not disagree about whether it is
    // publishable.
    const plan = await runCli(['policy', 'broadcast-plan', BASE]);
    const encode = await runCli(['policy', 'encode-config', BASE]);
    expect(plan.status).to.equal(encode.status);
  });

  it('refuses a step the network cannot relay, as encode-config does', async () => {
    const file = withMembership(FOUR_MEMBERS);
    const plan = await runCli(['policy', 'broadcast-plan', file]);
    const encode = await runCli(['policy', 'encode-config', file]);
    expect(plan.status, 'a plan with an unrelayable step is not a plan').to.not.equal(0);
    expect(`${plan.stderr}`).to.contain('exceeds the 80-byte');
    expect(plan.status).to.equal(encode.status);
  });

  it('still plans a config that says who its grants are for', async () => {
    const { status, stdout } = await runCli(['policy', 'broadcast-plan', withMembership()]);
    expect(status, stdout).to.equal(0);
    expect(stdout).to.contain('Bootstrap broadcast plan');
    expect(stdout, 'the membership step the empty list was hiding').to.contain('membership');
  });
});

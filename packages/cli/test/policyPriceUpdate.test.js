/**
 * price-update answers the question the network asks. It refuses without a FLUX/USD
 * rate (both totals would convert to zero), and its verdict is checkFreeUpdate's —
 * whether anything metered went up, whether the term grew, whether the components
 * kept their shape — not whether the new spec is cheaper.
 */
import { expect } from 'chai';
import { runCli, runCliJson } from './helpers/runCli.js';
import { fixtureFile } from './helpers/callHandler.js';

const RATE = ['--flux-usd-price-e4', '691'];

// Generated rather than written out, so the fixture cannot drift from the schema.
const BASE = JSON.parse((await runCli(['spec', 'generate', '--owner', '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', '--profile', 'typical'])).stdout);
const componentName = Object.keys(BASE.components)[0];

/** The base spec with one component field changed. */
function variant(mutate) {
  const spec = JSON.parse(JSON.stringify(BASE));
  mutate(spec.components[componentName], spec);
  return fixtureFile(spec, 'spec.json');
}

const SAME = fixtureFile(BASE, 'spec.json');
const BIGGER = variant((c) => { c.cpu = 8; c.memory = 16000; });
// Much less cpu, one more billed domain: cheaper overall, and not free.
const CHEAPER_BUT_ADDS = variant((c) => {
  c.cpu = 0.1;
  const lb = Object.keys(c.loadBalancing)[0];
  c.loadBalancing[lb].customDomains = [...c.loadBalancing[lb].customDomains, 'second.example.com'];
});

describe('policy price-update', () => {
  describe('without a FLUX/USD rate', () => {
    it('refuses rather than answering from totals it could not compute', async () => {
      const result = await runCli(['policy', 'price-update', SAME, BIGGER]);
      expect(result.status, 'answered without a rate').to.not.equal(0);
      expect(result.stderr).to.match(/--flux-usd-price-e4/);
    });

    it('emits no verdict on stdout, which is where a caller reads one', async () => {
      // What matters is that nothing answerable is produced, not that the word
      // "free" is absent: the refusal on stderr uses the word.
      const result = await runCli(['policy', 'price-update', SAME, BIGGER]);
      expect(result.stdout).to.equal('');
    });
  });

  describe('the verdict comes from the free-update rule', () => {
    it('an identical spec is free, and says why', async () => {
      const { json } = await runCliJson(['policy', 'price-update', SAME, SAME, ...RATE, '--json']);
      expect(json.free).to.equal(true);
      expect(json.requiresPayment).to.equal(false);
      expect(json.freeReason).to.be.a('string');
    });

    it('a resource increase is not free, and names the resource', async () => {
      const { json } = await runCliJson(['policy', 'price-update', SAME, BIGGER, ...RATE, '--json']);
      expect(json.free).to.equal(false);
      expect(json.requiresPayment).to.equal(true);
      expect(json.freeReason).to.match(/cpu/);
      expect(json.difference).to.be.greaterThan(0);
    });

    it('a cheaper spec that adds a billed unit is still not free', async () => {
      // The whole point. `difference > 0` says free here — the update costs 44
      // FLUX LESS — and the network charges for it anyway, because a metered
      // quantity went up.
      const { json } = await runCliJson([
        'policy', 'price-update', SAME, CHEAPER_BUT_ADDS, ...RATE, '--json',
      ]);
      expect(json.difference, 'fixture is no longer cheaper').to.be.lessThan(0);
      expect(json.free, 'a cheaper spec that adds a billed unit was called free').to.equal(false);
      expect(json.freeReason).to.match(/customDomains/);
      expect(json.requiresPayment).to.equal(true);
    });
  });

  describe('what it does not know, it says', () => {
    it('reports that the update allowance was not checked', async () => {
      const { json } = await runCliJson(['policy', 'price-update', SAME, SAME, ...RATE, '--json']);
      // The rate limit counts an app's recent updates. This tool has no message
      // history, so a free verdict here can still be refused by the network.
      expect(json.rateLimitChecked).to.equal(false);
    });

    it('does not print a fee for a chargeable update it cannot compute', async () => {
      // The real fee credits unused time on the current term against the new
      // price, and this tool does not know when the app was registered, so it
      // prints no fee rather than a zero one next to "not free".
      const result = await runCli(['policy', 'price-update', SAME, CHEAPER_BUT_ADDS, ...RATE]);
      expect(result.status).to.equal(0);
      expect(result.stdout).to.match(/Chargeable/);
      expect(result.stdout, 'printed a fee of zero for a chargeable update')
        .to.not.match(/Pay 0\.0+ FLUX/);
    });
  });
});

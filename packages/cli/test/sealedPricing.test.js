import { expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { SealedSpecV9 } from '@runonflux/flux-spec-backend';
import { InsecureTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import {
  PricingEngine, extractPricingInputs, meteredQuantities, usedFeatures, checkFreeUpdate,
} from '@runonflux/flux-spec-policy';

const require = createRequire(import.meta.url);
const synthetic = require('../../spec/test/fixtures/synthetic-v9-specs.json');

// Every rate and fee non-zero, so a quantity the two vantages disagree on moves
// the price instead of hiding behind a zero rate.
const ENGINE = new PricingEngine({
  commodityRates: {
    cpuRate: 3, memoryRate: 5, storageRate: 7, stdPortRate: 11, premPortRate: 13,
    staticIpRate: 17, minPrice: 0, minPriceFluxSats: 0,
  },
  featureFees: new Proxy({}, { get: () => 19, has: () => true }),
  fluxUsdPriceE4: 10000,
  modifiers: {},
});

const ctx = (spec) => ({ height: 0, duration: spec.termSeconds({ height: 0 }), isEncrypted: true });

/**
 * The spec, and the same spec as a node that cannot decrypt holds it: sealed,
 * put on the wire, and read back from the wire alone.
 */
async function bothVantages(doc) {
  const readable = FluxAppSpecV9.deserialize(doc, { chain: Chain.MAIN });
  const sealed = await SealedSpecV9.fromSpec(readable, new InsecureTestCryptoProvider());
  const wire = JSON.parse(JSON.stringify(sealed.serialize()));
  return { readable, sealed: SealedSpecV9.deserialize(wire, { chain: Chain.MAIN }) };
}

// A sealed app and its cleartext are one app. Every node prices, gates and
// grades the sealed one from its cleartext half, so each answer must be the
// answer the contents give.
describe('a sealed v9 spec is priced exactly as its cleartext', () => {
  for (const [name, doc] of Object.entries(synthetic)) {
    describe(name, () => {
      let readable;
      let sealed;
      before(async () => { ({ readable, sealed } = await bothVantages(doc)); });

      it('is priced under the same model', () => {
        expect(sealed.pricingModel).to.equal(readable.pricingModel);
      });

      it('gives the pricer the same inputs', () => {
        expect(extractPricingInputs(sealed, { isEncrypted: true }))
          .to.deep.equal(extractPricingInputs(readable, { isEncrypted: true }));
      });

      it('costs the same', async () => {
        const [fromSealed, fromReadable] = await Promise.all([
          ENGINE.price(sealed, ctx(sealed)), ENGINE.price(readable, ctx(readable)),
        ]);
        expect(meteredQuantities(fromSealed)).to.deep.equal(meteredQuantities(fromReadable));
        expect(fromReadable.total).to.be.a('number');
        expect(fromSealed.total).to.equal(fromReadable.total);
      });

      it('uses the same features', () => {
        expect([...usedFeatures(sealed, true)]).to.deep.equal([...usedFeatures(readable, true)]);
      });

      it('carries a summary its contents agree with', async () => {
        const opened = await sealed.decrypt(new InsecureTestCryptoProvider());
        expect(opened.name).to.equal(readable.name);
      });
    });
  }

  it('grades every update between two of them the same way', async () => {
    const vantages = await Promise.all(Object.values(synthetic).map(bothVantages));
    const metered = async (spec) => meteredQuantities(await ENGINE.price(spec, ctx(spec)));
    const verdict = async (from, to) => checkFreeUpdate({
      oldSpec: from,
      newSpec: to,
      oldTermSeconds: from.termSeconds({ height: 0 }),
      newTermSeconds: to.termSeconds({ height: 0 }),
      oldMetered: await metered(from),
      newMetered: await metered(to),
      recentEvents: [],
      asOf: Date.UTC(2026, 0, 1),
    });
    let free = 0;
    for (const a of vantages) {
      for (const b of vantages) {
        // eslint-disable-next-line no-await-in-loop
        const [fromSealed, fromReadable] = await Promise.all([
          verdict(a.sealed, b.sealed), verdict(a.readable, b.readable),
        ]);
        expect(fromSealed, `${a.readable.name} -> ${b.readable.name}`).to.deep.equal(fromReadable);
        if (fromReadable.free) free += 1;
      }
    }
    // Both outcomes occur, so the agreement is not the agreement of a rule
    // that answers one way whatever it is given.
    expect(free).to.be.above(0);
    expect(free).to.be.below(vantages.length * vantages.length);
  });
});

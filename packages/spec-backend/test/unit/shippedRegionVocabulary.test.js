import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { FluxAppSpecV8, convertGeolocation } from '../../src/index.js';

/**
 * A legacy region pin resolves through the vocabulary the library ships, with
 * nothing for a consumer to supply.
 */
describe('the shipped region vocabulary', () => {
  it('resolves a region name', () => {
    const r = convertGeolocation(['acEU_FI_Uusimaa']);
    expect(r.unresolved).to.have.length(0);
    expect(r.geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
  });

  it('still reports a name the vocabulary does not carry', () => {
    // The control. A library that resolved everything would pass the case above
    // by answering rather than by carrying the table.
    expect(convertGeolocation(['acEU_FI_Nowhereshire']).unresolved).to.have.length(1);
  });
});

/**
 * What a legacy spec's placement does with a region nobody can read.
 *
 * Two causes, one answer. The vocabulary may simply lack a name (`Moscow`,
 * `Rīga`, `Land Berlin`), or the owner may have named a region that is not in
 * the country they picked (`DE|Geneva`, `FR|Uusimaa`, `PL|North Holland`).
 * Neither can be resolved, and inventing an answer for either would place the
 * app against a rule nobody wrote.
 *
 * So the entry is dropped and the placement answers from what is left. Dropping
 * is the conservative direction for an allow. It is not for a deny, but
 * widening an unreadable deny to its country is worse: a region-level deny
 * almost always sits beside an allow of the same country (`allow ES, deny
 * ES|Canary Islands`), and widening it cancels its own allow.
 */
describe('a legacy placement with an unreadable region', () => {
  /** @param {string[]} geolocation */
  const docWith = (geolocation) => ({
    version: 8,
    name: 'regionprobe',
    description: '',
    owner: '1KPKzGVF6eGqzcxi5UQBnvWYtRfWfKmjjq',
    compose: [{
      name: 'web',
      description: '',
      repotag: 'nginx:latest',
      ports: [31000],
      domains: [''],
      environmentParameters: [],
      commands: [],
      containerPorts: [80],
      containerData: '/data',
      cpu: 1,
      ram: 1000,
      hdd: 10,
      repoauth: '',
    }],
    instances: 3,
    contacts: [],
    geolocation,
    expire: 22000,
    nodes: [],
    staticip: false,
    enterprise: '',
  });

  it('answers, using only the entries it could read', () => {
    // The shape the chain actually carries: allow Spain, ban a region whose
    // name the vocabulary does not have.
    const spec = FluxAppSpecV8.deserialize(docWith(['acEU_ES', 'a!cEU_ES_Canary Islands']), { chain: Chain.MAIN });
    const { placement } = spec;

    expect(placement.geoAllow).to.deep.equal([{ continent: 'EU', country: 'ES' }]);
    // Dropped, not widened to `deny ES` — that would cancel the allow above and
    // leave the app nowhere to run.
    expect(placement.geoDeny).to.equal(null);
    expect(placement.isAllowedIn({ continent: 'EU', country: 'ES', region: 'ES-CN' })).to.equal(true);
    expect(placement.hasGeoRestrictions()).to.equal(true);
  });

  it('places the app nowhere when nothing in the rule could be read', () => {
    // `DE|Geneva` — a real entry from the chain, and a region that is not in
    // that country. The owner wrote an allow list; install time keeps comparing
    // the entry it cannot read and places the app on no node, and so does this.
    const spec = FluxAppSpecV8.deserialize(docWith(['acEU_DE_Geneva']), { chain: Chain.MAIN });
    const { placement } = spec;

    expect(placement.geoAllow).to.deep.equal([]);
    expect(placement.hasGeoRestrictions()).to.equal(true);
    expect(placement.isAllowedIn({ continent: 'NA', country: 'US', region: 'US-CA' })).to.equal(false);
    expect(placement.isAllowedIn({ continent: 'EU', country: 'DE' })).to.equal(false);
  });

  it('keeps a rule it can read', () => {
    // The control: a placement that answers for the readable case as well would
    // pass both tests above without carrying the vocabulary at all.
    const spec = FluxAppSpecV8.deserialize(docWith(['acEU_FI_Uusimaa']), { chain: Chain.MAIN });
    expect(spec.placement.geoAllow).to.deep.equal([
      { continent: 'EU', country: 'FI', region: 'FI-18' },
    ]);
    expect(spec.placement.isAllowedIn({ continent: 'NA', country: 'US' })).to.equal(false);
  });
});

import { expect } from 'chai';
import { inlineStorageRefs } from '../../src/conversion/storageRefs.js';

/** A resolver serving one payload, recording the links it was asked for. */
function serving(payload) {
  const asked = [];
  const resolve = async (link) => {
    asked.push(link);
    return payload;
  };
  return { resolve, asked };
}

describe('inlineStorageRefs', () => {
  it('inlines an F_S_ENV reference and reports it', async () => {
    const { resolve, asked } = serving(['KEY=value', 'FOO=bar=baz']);
    const components = { web: { env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc', EXISTING: 'keep' } } };

    expect(await inlineStorageRefs(components, resolve)).to.equal(true);
    expect(components.web.env).to.deep.equal({ EXISTING: 'keep', KEY: 'value', FOO: 'bar=baz' });
    expect(asked).to.deep.equal(['https://storage.runonflux.io/v1/env/abc']);
  });

  it('inlines an F_S_CMD reference in place, keeping the other arguments', async () => {
    const { resolve } = serving(['--token', 'abc']);
    const components = { web: { cmd: ['run', 'F_S_CMD=https://storage.runonflux.io/v1/cmd/abc', '--verbose'] } };

    expect(await inlineStorageRefs(components, resolve)).to.equal(true);
    expect(components.web.cmd).to.deep.equal(['run', '--token', 'abc', '--verbose']);
  });

  // The link is everything after the marker, so one carrying the marker again
  // inside its own query is still fetched whole.
  it('reads a command link whole', async () => {
    const { resolve, asked } = serving(['--x']);
    const link = 'https://storage.runonflux.io/v1/cmd/abc?next=F_S_CMD=more';

    await inlineStorageRefs({ web: { cmd: [`F_S_CMD=${link}`] } }, resolve);

    expect(asked).to.deep.equal([link]);
  });

  it('answers false and fetches nothing when there is no reference', async () => {
    const { resolve, asked } = serving(['A=1']);
    const components = { web: { env: { A: '1' }, cmd: ['serve'] } };

    expect(await inlineStorageRefs(components, resolve)).to.equal(false);
    expect(asked).to.deep.equal([]);
    expect(components.web).to.deep.equal({ env: { A: '1' }, cmd: ['serve'] });
  });

  it('refuses a reference it has no resolver for, rather than leave it in the draft', async () => {
    for (const component of [
      { env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } },
      { cmd: ['F_S_CMD=https://storage.runonflux.io/v1/cmd/abc'] },
    ]) {
      let threw;
      try { await inlineStorageRefs({ web: component }); } catch (e) { threw = e; }
      expect(threw?.message, JSON.stringify(component)).to.match(/Component web keeps its configuration in Flux Storage; upgrading it needs resolveStorageRef/);
    }
  });

  it('fails when the fetch fails', async () => {
    const resolve = async () => { throw new Error('network down'); };
    let threw;
    try {
      await inlineStorageRefs({ web: { env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } } }, resolve);
    } catch (e) { threw = e; }
    expect(threw?.message).to.equal('network down');
  });

  for (const [what, payload] of [
    ['not an array', { not: 'an array' }],
    ['200 items', Array.from({ length: 200 }, (_, i) => `K${i}=v`)],
    ['an item that is not a string', ['A=1', 7]],
    ['an item of 5,000,001 characters', [`A=${'x'.repeat(4_999_999)}`]],
  ]) {
    it(`refuses a payload that is ${what}`, async () => {
      for (const component of [
        { env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } },
        { cmd: ['F_S_CMD=https://storage.runonflux.io/v1/cmd/abc'] },
      ]) {
        let threw;
        try { await inlineStorageRefs({ web: component }, serving(payload).resolve); } catch (e) { threw = e; }
        expect(threw?.message, JSON.stringify(Object.keys(component))).to.match(/for component web from Flux Storage are invalid/);
      }
    });
  }

  it('takes a payload at its limits', async () => {
    const components = { web: { env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } } };
    const payload = [`A=${'x'.repeat(4_999_998)}`, ...Array.from({ length: 198 }, (_, i) => `K${i}=v`)];

    expect(await inlineStorageRefs(components, serving(payload).resolve)).to.equal(true);
    expect(Object.keys(components.web.env)).to.have.length(199);
  });
});

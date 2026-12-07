import { assert, expect } from 'chai';
import { inlineStorageRefs } from '../../src/conversion/storageRefs.js';

/** @typedef {import('@runonflux/flux-spec').AppComponentV9Wire} AppComponentV9Wire */

/**
 * A component as inlineStorageRefs reads it: its `env` and `cmd`, and nothing
 * else, so the rest of the wire shape is left out.
 * @param {Pick<AppComponentV9Wire, 'env'|'cmd'>} fields
 * @returns {AppComponentV9Wire}
 */
const wireComponent = (fields) => /** @type {AppComponentV9Wire} */ (fields);

/**
 * A resolver serving one payload, recording the links it was asked for.
 * @param {unknown} payload
 */
function serving(payload) {
  /** @type {string[]} */
  const asked = [];
  /** @param {string} link */
  const resolve = async (link) => {
    asked.push(link);
    return payload;
  };
  return { resolve, asked };
}

describe('inlineStorageRefs', () => {
  it('inlines an F_S_ENV reference and reports it', async () => {
    const { resolve, asked } = serving(['KEY=value', 'FOO=bar=baz']);
    const components = { web: wireComponent({ env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc', EXISTING: 'keep' } }) };

    expect(await inlineStorageRefs(components, resolve)).to.equal(true);
    expect(components.web.env).to.deep.equal({ EXISTING: 'keep', KEY: 'value', FOO: 'bar=baz' });
    expect(asked).to.deep.equal(['https://storage.runonflux.io/v1/env/abc']);
  });

  it('inlines an F_S_CMD reference in place, keeping the other arguments', async () => {
    const { resolve } = serving(['--token', 'abc']);
    const components = { web: wireComponent({ cmd: ['run', 'F_S_CMD=https://storage.runonflux.io/v1/cmd/abc', '--verbose'] }) };

    expect(await inlineStorageRefs(components, resolve)).to.equal(true);
    expect(components.web.cmd).to.deep.equal(['run', '--token', 'abc', '--verbose']);
  });

  // The link is everything after the marker, so one carrying the marker again
  // inside its own query is still fetched whole.
  it('reads a command link whole', async () => {
    const { resolve, asked } = serving(['--x']);
    const link = 'https://storage.runonflux.io/v1/cmd/abc?next=F_S_CMD=more';

    await inlineStorageRefs({ web: wireComponent({ cmd: [`F_S_CMD=${link}`] }) }, resolve);

    expect(asked).to.deep.equal([link]);
  });

  it('answers false and fetches nothing when there is no reference', async () => {
    const { resolve, asked } = serving(['A=1']);
    const components = { web: wireComponent({ env: { A: '1' }, cmd: ['serve'] }) };

    expect(await inlineStorageRefs(components, resolve)).to.equal(false);
    expect(asked).to.deep.equal([]);
    expect(components.web).to.deep.equal({ env: { A: '1' }, cmd: ['serve'] });
  });

  it('refuses a reference it has no resolver for, rather than leave it in the draft', async () => {
    for (const component of [
      wireComponent({ env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } }),
      wireComponent({ cmd: ['F_S_CMD=https://storage.runonflux.io/v1/cmd/abc'] }),
    ]) {
      /** @type {unknown} */
      let threw;
      try { await inlineStorageRefs({ web: component }); } catch (e) { threw = e; }
      assert.instanceOf(threw, Error, JSON.stringify(component));
      expect(threw.message, JSON.stringify(component)).to.match(/Component web keeps its configuration in Flux Storage; upgrading it needs resolveStorageRef/);
    }
  });

  it('fails when the fetch fails', async () => {
    const resolve = async () => { throw new Error('network down'); };
    /** @type {unknown} */
    let threw;
    try {
      await inlineStorageRefs({ web: wireComponent({ env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } }) }, resolve);
    } catch (e) { threw = e; }
    assert.instanceOf(threw, Error);
    expect(threw.message).to.equal('network down');
  });

  /** @type {Array<[string, unknown]>} */
  const payloads = [
    ['not an array', { not: 'an array' }],
    ['200 items', Array.from({ length: 200 }, (_, i) => `K${i}=v`)],
    ['an item that is not a string', ['A=1', 7]],
    ['an item of 5,000,001 characters', [`A=${'x'.repeat(4_999_999)}`]],
  ];
  for (const [what, payload] of payloads) {
    it(`refuses a payload that is ${what}`, async () => {
      for (const component of [
        wireComponent({ env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } }),
        wireComponent({ cmd: ['F_S_CMD=https://storage.runonflux.io/v1/cmd/abc'] }),
      ]) {
        /** @type {unknown} */
      let threw;
        try { await inlineStorageRefs({ web: component }, serving(payload).resolve); } catch (e) { threw = e; }
        assert.instanceOf(threw, Error, JSON.stringify(Object.keys(component)));
        expect(threw.message, JSON.stringify(Object.keys(component))).to.match(/for component web from Flux Storage are invalid/);
      }
    });
  }

  it('takes a payload at its limits', async () => {
    const components = { web: wireComponent({ env: { F_S_ENV: 'https://storage.runonflux.io/v1/env/abc' } }) };
    const payload = [`A=${'x'.repeat(4_999_998)}`, ...Array.from({ length: 198 }, (_, i) => `K${i}=v`)];

    expect(await inlineStorageRefs(components, serving(payload).resolve)).to.equal(true);
    expect(Object.keys(components.web.env ?? {})).to.have.length(199);
  });
});

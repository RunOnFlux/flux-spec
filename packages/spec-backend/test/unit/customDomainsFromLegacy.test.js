import { expect } from 'chai';
import { customDomainsFromLegacy } from '../../src/conversion/domains.js';

// The v9 customDomains field has exactly two legal shapes: null, or a non-empty array.
// An empty array is a third spelling of "none" that the submission schema rejects and
// that serializes into the signed canonical form instead of being omitted as the
// default — so this helper must never return one.
describe('customDomainsFromLegacy', () => {
  describe('yields null when the port has no custom domain', () => {
    /** @type {Array<[string, string|null|undefined]>} */
    const cases = [
      ['an empty string — the legacy "no domain on this port" value', ''],
      ['undefined (port index absent from the domains array)', undefined],
      ['null', null],
      ['a string of only separators', ',,'],
      ['a string of only whitespace', '   '],
      ['whitespace around empty entries', ' , , '],
    ];
    for (const [label, input] of cases) {
      it(label, () => {
        expect(customDomainsFromLegacy(input)).to.be.null;
      });
    }
  });

  describe('yields a non-empty array when it has one', () => {
    it('a single domain', () => {
      expect(customDomainsFromLegacy('a.com')).to.deep.equal(['a.com']);
    });

    it('splits the legacy comma-packed form', () => {
      expect(customDomainsFromLegacy('a.com,b.com')).to.deep.equal(['a.com', 'b.com']);
    });

    it('lowercases a hostname, which v9 requires and which resolves to the same place', () => {
      expect(customDomainsFromLegacy('MyApp.Example.COM')).to.deep.equal(['myapp.example.com']);
    });

    it('trims whitespace that would otherwise never match a host header', () => {
      expect(customDomainsFromLegacy('a.com, b.com')).to.deep.equal(['a.com', 'b.com']);
    });

    it('drops empty entries but keeps the real ones', () => {
      expect(customDomainsFromLegacy('a.com,,b.com')).to.deep.equal(['a.com', 'b.com']);
    });
  });

  it('never returns an empty array', () => {
    for (const input of ['', ' ', ',', ',,', ' , ', null, undefined, 0, false]) {
      // @ts-expect-error a caller in plain JavaScript can pass a number or a boolean
      const result = customDomainsFromLegacy(input);
      expect(result, `input ${JSON.stringify(input)}`).to.not.deep.equal([]);
    }
  });
});

import { expect } from 'chai';
import { convertGeolocation } from '../../src/conversion/geolocation.js';
import { REGION_NAME_COUNT } from '../helpers/regionResolver.js';

describe('convertGeolocation', () => {
  // The vocabulary @runonflux/flux-region-map ships, not a stand-in.

  describe('empty / no restrictions', () => {
    it('returns nulls for empty array', () => {
      const { geoAllow, geoDeny, warnings } = convertGeolocation([]);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.be.null;
      expect(warnings).to.have.length(0);
    });

    it('returns nulls for null', () => {
      const { geoAllow, geoDeny } = convertGeolocation(null);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.be.null;
    });

    it('returns nulls for undefined', () => {
      const { geoAllow, geoDeny } = convertGeolocation(undefined);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.be.null;
    });
  });

  describe('allow entries', () => {
    it('parses continent only: acEU', () => {
      const { geoAllow, geoDeny, warnings } = convertGeolocation(['acEU']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(geoDeny).to.be.null;
      expect(warnings).to.have.length(0);
    });

    it('parses continent + country: acNA_US', () => {
      const { geoAllow } = convertGeolocation(['acNA_US']);
      expect(geoAllow).to.deep.equal([{ continent: 'NA', country: 'US' }]);
    });

    it('parses continent + country + region: acNA_US_California', () => {
      const { geoAllow } = convertGeolocation(['acNA_US_California']);
      expect(geoAllow).to.deep.equal([{ continent: 'NA', country: 'US', region: 'US-CA' }]);
    });

    it('parses multiple allow entries', () => {
      const { geoAllow } = convertGeolocation(['acNA', 'acEU']);
      expect(geoAllow).to.have.length(2);
      expect(geoAllow?.[0]?.continent).to.equal('NA');
      expect(geoAllow?.[1]?.continent).to.equal('EU');
    });
  });

  describe('deny entries', () => {
    it('parses deny: a!cNA', () => {
      const { geoAllow, geoDeny } = convertGeolocation(['a!cNA']);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.deep.equal([{ continent: 'NA' }]);
    });

    it('parses deny with country: a!cEU_RU', () => {
      const { geoDeny } = convertGeolocation(['a!cEU_RU']);
      expect(geoDeny).to.deep.equal([{ continent: 'EU', country: 'RU' }]);
    });
  });

  describe('mixed allow and deny', () => {
    it('parses both allow and deny', () => {
      const { geoAllow, geoDeny } = convertGeolocation(['acEU', 'a!cAS_CN']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(geoDeny).to.deep.equal([{ continent: 'AS', country: 'CN' }]);
    });

    it('production example: acEU + a!cNA_NONE_NONE keeps the allow and drops the ban', () => {
      // The deny banned nothing at install time: a forbidden entry is compared
      // whole, and `NA_NONE_NONE` names a region no node reports. Converting it
      // to { continent: 'NA' } would have banned North America outright — a ban
      // this production spec never had. The allow is untouched by that.
      const { geoAllow, geoDeny, warnings } = convertGeolocation(['acEU', 'a!cNA_NONE_NONE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(geoDeny).to.be.null;
      expect(warnings.some((w) => w.includes('a!cNA_NONE_NONE') && w.includes('dropped'))).to.be.true;
    });
  });

  describe('_NONE placeholders', () => {
    it('drops a deny whose country slot is NONE: a!cNA_NONE_NONE', () => {
      // install time reads three parts here and resolves the region in neither
      // vocabulary, so the entry bans nothing. Stripping the placeholders and
      // keeping what surrounds them would invent a ban on a whole continent.
      const { geoDeny, warnings } = convertGeolocation(['a!cNA_NONE_NONE']);
      expect(geoDeny).to.be.null;
      expect(warnings.some((w) => w.includes('dropped'))).to.be.true;
    });

    it('strips NONE from country position: acEU_NONE', () => {
      const { geoAllow, warnings } = convertGeolocation(['acEU_NONE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(warnings.some((w) => w.includes('_NONE'))).to.be.true;
    });
  });

  describe('region mapping', () => {
    it('maps known regions to full ISO 3166-2 codes', () => {
      expect(convertGeolocation(['acNA_US_California']).geoAllow?.[0]?.region).to.equal('US-CA');
      expect(convertGeolocation(['acEU_FR_Île-de-France']).geoAllow?.[0]?.region).to.equal('FR-IDF');
      expect(convertGeolocation(['acEU_DE_Bavaria']).geoAllow?.[0]?.region).to.equal('DE-BY');
    });

    it('maps names exactly as ip-api spells them, spaces and diacritics included', () => {
      expect(convertGeolocation(['acNA_US_North Carolina']).geoAllow?.[0]?.region).to.equal('US-NC');
      expect(convertGeolocation(["a!cEU_FR_Provence-Alpes-Côte d'Azur"]).geoDeny?.[0]?.region).to.equal('FR-PAC');
      expect(convertGeolocation(['acEU_FR_Hauts-de-France']).geoAllow?.[0]?.region).to.equal('FR-HDF');
    });

    it('maps Prague to CZ-10', () => {
      expect(convertGeolocation(['acEU_CZ_Prague']).geoAllow?.[0]?.region).to.equal('CZ-10');
    });

    it('does not resolve space-stripped spellings', () => {
      // Space-stripped aliases are not in the vocabulary and resolve to nothing.
      for (const entry of ['acEU_CZ_PRG', 'acEU_FR_IleDeFrance', 'acNA_US_NewYork']) {
        const { geoAllow, unresolved } = convertGeolocation([entry]);
        expect(geoAllow, entry).to.deep.equal([]);
        expect(unresolved, entry).to.have.length(1);
      }
    });

    it('reports an allow whose region does not resolve, instead of widening it', () => {
      // A region that does not resolve drops the entry; it never widens to the
      // country.
      const { geoAllow, unresolved } = convertGeolocation(['acEU_FR_SomeUnknownRegion']);
      expect(unresolved[0]?.list).to.equal('allow');
      expect(geoAllow).to.deep.equal([]);
      expect(unresolved).to.deep.equal([{
        entry: 'acEU_FR_SomeUnknownRegion', list: 'allow', country: 'FR', region: 'SomeUnknownRegion',
      }]);
    });

    it('reports a deny whose region does not resolve, rather than dropping it quietly', () => {
      const { geoDeny, unresolved } = convertGeolocation(['a!cNA_US_SomeUnknownRegion']);
      expect(unresolved[0]?.list).to.equal('deny');
      expect(geoDeny).to.be.null;
      expect(unresolved).to.have.length(1);
      expect(unresolved[0]?.region).to.equal('SomeUnknownRegion');
    });

    it('keeps a deny whose region maps', () => {
      const { geoDeny } = convertGeolocation(['a!cNA_US_Hawaii']);
      expect(geoDeny).to.deep.equal([{ continent: 'NA', country: 'US', region: 'US-HI' }]);
    });

    it('will not borrow a region from another country', () => {
      // The vocabulary carries Quebec, under CA. Asked for it under US it
      // answers nothing, and nothing is what this converts to.
      const { geoAllow, unresolved } = convertGeolocation(['acNA_US_Quebec']);
      expect(geoAllow).to.deep.equal([]);
      expect(unresolved).to.have.length(1);
      expect(convertGeolocation(['acNA_CA_Quebec']).geoAllow).to.deep.equal([
        { continent: 'NA', country: 'CA', region: 'CA-QC' },
      ]);
    });
  });

  describe('_ALL wildcards', () => {
    it('strips a trailing _ALL at country position: acEU_ALL', () => {
      const { geoAllow, warnings } = convertGeolocation(['acEU_ALL']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(warnings).to.have.length(0);
    });

    it('strips a trailing _ALL at region position: acEU_CZ_ALL', () => {
      const { geoAllow } = convertGeolocation(['acEU_CZ_ALL']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'CZ' }]);
    });

    it('acALL means no allow restriction at all', () => {
      const { geoAllow, geoDeny } = convertGeolocation(['acALL']);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.be.null;
    });

    it('acALL subsumes other allow entries, with warning', () => {
      const { geoAllow, warnings } = convertGeolocation(['acALL', 'acEU']);
      expect(geoAllow).to.be.null;
      expect(warnings.some((w) => w.includes('subsumed'))).to.be.true;
    });

    it('drops a!cALL, which install time never honored', () => {
      const { geoDeny, warnings } = convertGeolocation(['a!cALL', 'a!cEU_RU']);
      expect(geoDeny).to.deep.equal([{ continent: 'EU', country: 'RU' }]);
      expect(warnings.some((w) => w.includes('dropped'))).to.be.true;
    });
  });

  describe('a region already written as an ISO 3166-2 code', () => {
    // Legacy specs carry the region slot in either vocabulary and install time
    // resolves both, so a code of the entry's own country is kept.
    it('keeps a code belonging to the entry country, in an allow', () => {
      const { geoAllow } = convertGeolocation(['acEU_FI_FI-18']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
      // the pin survived rather than widening to the whole of Finland
      expect(geoAllow?.[0]?.region).to.not.be.undefined;
    });

    it('keeps a code belonging to the entry country, in a deny', () => {
      const { geoDeny } = convertGeolocation(['a!cEU_FI_FI-18']);
      expect(geoDeny).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
      // the ban survived rather than being dropped as unprovable
      expect(geoDeny?.[0]?.region).to.equal('FI-18');
    });

    it('refuses a code belonging to a different country', () => {
      // DE-BY is a real code, but not Finland's — same rule the name path
      // applies to Quebec-under-US, and the one v9 enforces in validateSemantics.
      const { geoAllow, unresolved } = convertGeolocation(['acEU_FI_DE-BY']);
      expect(geoAllow).to.deep.equal([]);
      expect(unresolved).to.have.length(1);
      expect(unresolved[0]?.region).to.equal('DE-BY');
    });
  });

  describe('a deny install time could not prove bans nothing', () => {
    // Each case pairs the dropped entry with a ban that must survive, so a
    // converter that dropped every deny could not satisfy these.
    it('drops <CONT>_ALL, which asks for a node whose country is the string ALL', () => {
      const { geoDeny, warnings } = convertGeolocation(['a!cEU_ALL', 'a!cAS_CN']);
      expect(geoDeny).to.deep.equal([{ continent: 'AS', country: 'CN' }]);
      expect(warnings.some((w) => w.includes('a!cEU_ALL') && w.includes('dropped'))).to.be.true;
    });

    it('drops a _NONE region placeholder rather than banning the country', () => {
      const { geoDeny } = convertGeolocation(['a!cEU_DE_NONE', 'a!cAS_CN']);
      expect(geoDeny).to.deep.equal([{ continent: 'AS', country: 'CN' }]);
    });

    it('drops an _ALL region placeholder rather than banning the country', () => {
      const { geoDeny } = convertGeolocation(['a!cEU_DE_ALL', 'a!cAS_CN']);
      expect(geoDeny).to.deep.equal([{ continent: 'AS', country: 'CN' }]);
    });

    it('still bans what install time bans, at every granularity', () => {
      // The companion to the four drops above: continent, country and region
      // denies all survive, so dropping is selective rather than wholesale.
      const { geoDeny } = convertGeolocation(['a!cNA', 'a!cEU_DE', 'a!cNA_US_Hawaii']);
      expect(geoDeny).to.deep.equal([
        { continent: 'NA' },
        { continent: 'EU', country: 'DE' },
        { continent: 'NA', country: 'US', region: 'US-HI' },
      ]);
    });
  });

  describe('the shipped vocabulary', () => {
    it('carries region names beyond the common ones', () => {
      // Uusimaa resolves through the shipped vocabulary.
      expect(REGION_NAME_COUNT).to.be.above(2000);
      const { geoAllow } = convertGeolocation(['acEU_FI_Uusimaa']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
    });

    describe('a name it does not carry', () => {
      // The control. A vocabulary that answered everything would pass the cases
      // above without carrying anything.

      it('drops the entry and reports it', () => {
        const { geoAllow, unresolved } = convertGeolocation(['acEU_FI_Nowhereshire']);
        expect(geoAllow).to.deep.equal([]);
        expect(unresolved).to.deep.equal([{
          list: 'allow',
          entry: 'acEU_FI_Nowhereshire', country: 'FI', region: 'Nowhereshire',
        }]);
      });

      it('drops a region that is not in the country named', () => {
        // `DE|Geneva`, from the chain. Unmappable by anyone: the region belongs
        // to another country, so there is no code to resolve it to.
        const { geoAllow, unresolved } = convertGeolocation(['acEU_DE_Geneva']);
        expect(geoAllow).to.deep.equal([]);
        expect(unresolved).to.have.length(1);
      });

      it('still reads a code, which needs no vocabulary at all', () => {
        const { geoAllow, unresolved } = convertGeolocation(['acEU_FI_FI-18']);
        expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
        expect(unresolved).to.be.empty;
      });

      it('still converts everything with no region in it', () => {
        const { geoAllow, geoDeny } = convertGeolocation(['acEU_FI', 'a!cAS_CN']);
        expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI' }]);
        expect(geoDeny).to.deep.equal([{ continent: 'AS', country: 'CN' }]);
      });
    });
  });

  describe('oldest-style aXX / bXX pins', () => {
    // These pins are a conjunction: install time throws on the first one the
    // node fails, so every one of them has to hold at once. geoAllow is a
    // disjunction, so each case below asserts the INTERSECTION — and the cases
    // that matter are the ones with two constraints in them, because one
    // constraint cannot tell an AND from an OR.
    it('converts a lone continent pin: aEU', () => {
      const { geoAllow, warnings } = convertGeolocation(['aEU']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(warnings).to.have.length(0);
    });

    it('converts a lone country pin with its continent derived: bFR', () => {
      const { geoAllow } = convertGeolocation(['bFR']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FR' }]);
    });

    it('narrows a continent pin to the country pin beside it', () => {
      // An allow pin and a continent entry intersect: Germany, not Europe.
      const { geoAllow } = convertGeolocation(['aEU', 'bDE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'DE' }]);
    });

    it('narrows contradicting pins to nowhere, not to either one of them', () => {
      // No node is in North America and in Germany, and install time refuses
      // every one of them. An empty allow list says that; null would say the
      // opposite.
      const { geoAllow } = convertGeolocation(['aNA', 'bDE']);
      expect(geoAllow).to.deep.equal([]);
      expect(geoAllow).to.not.be.null;
    });

    it('applies a country pin to the modern entries beside it', () => {
      // install time guards the CONTINENT pin on the absence of ac/a!c entries
      // and puts no guard at all on the country pin, so this is EU and FI.
      const { geoAllow } = convertGeolocation(['acEU', 'bFI']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI' }]);
    });

    it('narrows to nowhere when the country pin contradicts the allow list', () => {
      const { geoAllow } = convertGeolocation(['bFR', 'acEU_DE']);
      expect(geoAllow).to.deep.equal([]);
    });

    it('distributes a country pin across every entry in the allow list', () => {
      // The control that must pass sits in the same assertion: DE survives, so
      // the empty result for NA is the intersection working rather than the
      // whole list being discarded.
      const { geoAllow } = convertGeolocation(['acEU_DE', 'acNA_US', 'bDE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'DE' }]);
    });

    it('keeps a country pin against acALL, which every location satisfies', () => {
      const { geoAllow } = convertGeolocation(['acALL', 'bFR']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FR' }]);
    });

    it('switches a continent pin off when modern entries are present', () => {
      const { geoAllow, warnings } = convertGeolocation(['aNA', 'acEU_DE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'DE' }]);
      expect(warnings.some((w) => w.includes('switched off'))).to.be.true;
    });

    it('switches a continent pin off for a deny entry as well as an allow', () => {
      // install time's guard is `!geoC.length && !geoCForbidden.length` — a
      // deny alone is enough to retire the continent pin.
      const { geoAllow, geoDeny } = convertGeolocation(['aEU', 'a!cEU_DE']);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.deep.equal([{ continent: 'EU', country: 'DE' }]);
    });

    it('keeps a country pin against a deny entry, which does not retire it', () => {
      const { geoAllow, geoDeny } = convertGeolocation(['bFI', 'a!cEU_DE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI' }]);
      expect(geoDeny).to.deep.equal([{ continent: 'EU', country: 'DE' }]);
    });

    it('takes the first pin of each kind, as install time\'s find() does', () => {
      const { geoAllow } = convertGeolocation(['aEU', 'aNA', 'bFI', 'bDE']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI' }]);
    });

    it('places nowhere for an unknown country, with warning', () => {
      // install time compares bZZ against every node's country and matches
      // none, so this app installs nowhere. Reporting null would publish it as
      // running anywhere.
      const { geoAllow, warnings } = convertGeolocation(['bZZ']);
      expect(geoAllow).to.deep.equal([]);
      expect(warnings.some((w) => w.includes('no known country'))).to.be.true;
    });

    it('places nowhere for a malformed continent pin', () => {
      // `a=EU` is on chain — a typo that install time compares as '=EU'
      // against every node's continent and never matches.
      const { geoAllow, warnings } = convertGeolocation(['a=EU']);
      expect(geoAllow).to.deep.equal([]);
      expect(warnings.some((w) => w.includes('no known continent'))).to.be.true;
    });
  });

  describe('an allow list none of which could be read', () => {
    // Install time keeps comparing the entries it cannot read and places the
    // app on no node. An empty list is what Placement reads as nowhere; null
    // would read as everywhere, the opposite of what the owner wrote.
    it('is placeable nowhere, not everywhere', () => {
      const { geoAllow, unresolved } = convertGeolocation(['acEU_FI_Nowhereshire', 'acXX']);
      expect(geoAllow).to.deep.equal([]);
      expect(unresolved).to.have.length(2);
    });

    it('keeps the entry it could read beside one it could not', () => {
      const { geoAllow, unresolved } = convertGeolocation(['acEU_FI_Uusimaa', 'acEU_FI_Nowhereshire']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
      expect(unresolved).to.have.length(1);
    });

    it('reports an entry that names no location at all', () => {
      const { geoAllow, unresolved } = convertGeolocation(['ac_NONE']);
      expect(geoAllow).to.deep.equal([]);
      expect(unresolved).to.deep.equal([{ entry: 'ac_NONE', list: 'allow' }]);
    });

    it('stays null with no allow entry at all, and for acALL', () => {
      // The control: null still means unconstrained where nothing constrains.
      expect(convertGeolocation(['a!cNA']).geoAllow).to.be.null;
      expect(convertGeolocation(['acALL']).geoAllow).to.be.null;
    });
  });

  describe('vocabulary guards', () => {
    it('drops an entry naming no known continent, and reports it', () => {
      const { geoAllow, warnings, unresolved } = convertGeolocation(['acXX_FR']);
      expect(geoAllow).to.deep.equal([]);
      expect(warnings.some((w) => w.includes('continent'))).to.be.true;
      expect(unresolved).to.deep.equal([{ entry: 'acXX_FR', list: 'allow' }]);
    });

    it('widens an allow with a malformed country to its continent', () => {
      const { geoAllow, warnings } = convertGeolocation(['acEU_France']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
      expect(warnings.some((w) => w.includes('widened'))).to.be.true;
    });

    it('drops a deny with a malformed country', () => {
      const { geoDeny, warnings } = convertGeolocation(['a!cEU_France']);
      expect(geoDeny).to.be.null;
      expect(warnings.some((w) => w.includes('dropped'))).to.be.true;
    });
  });

  describe('unrecognized format', () => {
    it('warns on unrecognized prefix', () => {
      const { geoAllow, geoDeny, warnings } = convertGeolocation(['xyzEU']);
      expect(geoAllow).to.be.null;
      expect(geoDeny).to.be.null;
      expect(warnings.some((w) => w.includes('Unrecognized'))).to.be.true;
    });

    it('skips empty strings', () => {
      const { geoAllow } = convertGeolocation(['', 'acEU', '']);
      expect(geoAllow).to.deep.equal([{ continent: 'EU' }]);
    });
  });

  describe('production fixtures', () => {
    it('converts acNA_US_California', () => {
      const { geoAllow } = convertGeolocation(['acNA_US_California']);
      expect(geoAllow?.[0]).to.deep.equal({
        continent: 'NA',
        country: 'US',
        region: 'US-CA',
      });
    });

    it('converts [acNA, acEU]', () => {
      const { geoAllow } = convertGeolocation(['acNA', 'acEU']);
      expect(geoAllow).to.have.length(2);
    });

    it('converts acNA_CA', () => {
      const { geoAllow } = convertGeolocation(['acNA_CA']);
      expect(geoAllow?.[0]).to.deep.equal({
        continent: 'NA',
        country: 'CA',
      });
    });
  });
});

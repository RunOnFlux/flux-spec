import { present } from '@runonflux/flux-spec/internal';
import { regionCodeFor } from '@runonflux/flux-region-map';
import { COUNTRY_CONTINENTS } from './countryContinents.js';

/** @import { GeoEntry } from '@runonflux/flux-spec' */
/** @import { UnresolvedRegion } from '@runonflux/flux-spec' */

/**
 * Convert v1-v8 geolocation DSL strings to v9 placement.geoAllow/geoDeny arrays.
 *
 * DSL format:
 *   acCONTINENT                → allow continent
 *   acCONTINENT_COUNTRY        → allow continent + country
 *   acCONTINENT_COUNTRY_REGION → allow continent + country + region
 *   a!cCONTINENT...            → deny
 *   acALL / ac<CONT>_ALL / ac<CONT>_<CC>_ALL → wildcard at that level
 *   aCONTINENT / bCOUNTRY      → oldest style continent / country pin
 *
 * The DSL is a conjunction and geoAllow is a disjunction, so converting one to
 * the other intersects rather than appends. Locations are a hierarchy —
 * continent, then country, then region — and intersection obeys one rule at
 * every level: where two terms both name a level they must agree, and where
 * only one names it, that one stands. `aEU` meeting `bDE` narrows to Germany
 * for the same reason `acEU_DE` meeting a region pin narrows to the region;
 * `aNA` meeting `bDE` narrows to nothing. An allow list that narrows to
 * nothing is emitted as an empty array, which `Placement` reads as the app
 * being placeable nowhere — the opposite of the null that means unconstrained.
 *
 * The region slot arrives in either of two vocabularies and install time reads
 * both: an ip-api regionName ('Uusimaa') or a full ISO 3166-2 code ('FI-18').
 * v9 entries carry the code — the vocabulary of the published iplocation table
 * nodes resolve locations from — so a name is translated and a code belonging
 * to the entry's own country is kept as it stands. A region in neither
 * vocabulary drops the entry, allow or deny, and reports it as unresolved: an
 * allow must not widen to a country the owner did not buy, and a ban that
 * cannot be proven must not widen either. An allow list every entry of which
 * was dropped is emitted empty, placeable nowhere, which is where install time
 * places it; only a list with no allow entry at all, or an acALL, is null.
 *
 * Allow and deny are read by different rules, because install time's are
 * different: `<CONT>_ALL` admits a whole continent in an allow and bans
 * nothing in a deny, where the entry is compared whole against a node's
 * location. Every deny shape install time cannot prove is dropped rather than
 * narrowed to the continent or country it mentions.
 *
 * @param {string[]|null|undefined} geoArray - Array of geolocation DSL strings
 * @returns {import('./types.js').GeolocationConversion}
 *   `unresolved` lists every entry dropped from a list that the owner has to
 *   restate, each saying which list it came from: with `country` and `region`
 *   for a region the vocabulary cannot spell, with `entry` alone for an entry
 *   that names no location at all.
 */
export function convertGeolocation(geoArray) {
  /** @type {string[]} */
  const warnings = [];

  if (!geoArray || geoArray.length === 0) {
    return { geoAllow: null, geoDeny: null, warnings, unresolved: [] };
  }

  const entries = geoArray.filter((e) => e && typeof e === 'string');
  // The two gates install time applies, kept apart because it applies them to
  // different pins: a country pin holds whatever else is present, while a
  // continent pin is switched off by an ac or an a!c entry alike.
  const hasAllowEntries = entries.some((e) => e.startsWith('ac'));
  const hasDenyEntries = entries.some((e) => e.startsWith('a!c'));

  /** @type {GeoEntry[]} */
  const allow = [];
  /** @type {GeoEntry[]} */
  const deny = [];
  /** @type {UnresolvedRegion[]} */
  const unresolved = [];
  let allowEverywhere = false;
  // First of each wins, matching install time's find()
  /** @type {string|null} */
  let continentPin = null;
  /** @type {string|null} */
  let countryPin = null;

  for (const entry of entries) {
    let isDeny = false;
    /** @type {string} */
    let remainder;

    if (entry.startsWith('a!c')) {
      isDeny = true;
      remainder = entry.slice(3);
    } else if (entry.startsWith('ac')) {
      isDeny = false;
      remainder = entry.slice(2);
    } else if (entry.startsWith('b')) {
      if (countryPin === null) countryPin = entry;
      continue;
    } else if (entry.startsWith('a')) {
      if (continentPin === null) continentPin = entry;
      continue;
    } else {
      warnings.push(`Unrecognized geolocation format: '${entry}'`);
      continue;
    }

    const parts = remainder.split('_');

    // A deny is read on the raw parts, before any stripping: install time does
    // not strip, and what it does with `_ALL`/`_NONE` is not the mirror of the
    // allow side. Everything about a deny is decided in there.
    if (isDeny) {
      const denyEntry = convertDenyEntry(parts, entry, warnings, unresolved);
      if (denyEntry) deny.push(denyEntry);
      continue;
    }

    // Strip _NONE placeholders
    let filtered = parts.filter((p) => p !== 'NONE' && p !== '');
    if (filtered.length < parts.length) {
      warnings.push(`_NONE placeholder removed from geolocation entry '${entry}'`);
    }

    // ALL wildcards: acALL allows every location; a trailing _ALL means
    // "everything at this level" and stripping it preserves the semantics.
    if (filtered[0] === 'ALL') {
      allowEverywhere = true;
      continue;
    }
    filtered = filtered.filter((p) => p !== 'ALL');

    if (filtered.length === 0) {
      warnings.push(`'${entry}' names no location; dropped`);
      unresolved.push({ entry, list: 'allow' });
      continue;
    }

    const [continent, country, ...regionParts] = filtered;
    if (!isContinentCode(continent)) {
      warnings.push(`'${entry}' names no known continent; dropped`);
      unresolved.push({ entry, list: 'allow' });
      continue;
    }

    /** @type {GeoEntry} */
    const geoEntry = { continent };
    if (country !== undefined) {
      if (!/^[A-Z]{2}$/.test(country)) {
        // A malformed country never matched a node at install time; widening an
        // allow to its continent is bounded.
        warnings.push(`'${entry}' names no valid country; widened to continent ${continent}`);
        allow.push(geoEntry);
        continue;
      }
      geoEntry.country = country;
      if (regionParts.length > 0) {
        const regionCode = resolveRegionCode(regionParts, country);
        if (!regionCode) {
          // Dropped from the list and reported, never widened to the country:
          // the owner bought a region, and a spec reading as the whole country
          // would say otherwise with nothing at the read site to contradict it.
          unresolved.push({
            entry, list: 'allow', country, region: regionParts.join('_'),
          });
          // eslint-disable-next-line no-continue
          continue;
        }
        geoEntry.region = regionCode;
      }
    }

    allow.push(geoEntry);
  }

  if (allowEverywhere) {
    if (allow.length > 0) {
      warnings.push('acALL allows every location; other allow entries are subsumed');
    }
    allow.length = 0;
  }

  /** @type {Array<GeoEntry|typeof NOWHERE>} */
  const pins = [];
  if (countryPin !== null) pins.push(countryPinTerm(countryPin, warnings));
  if (continentPin !== null) {
    if (hasAllowEntries || hasDenyEntries) {
      warnings.push(
        `Legacy continent pin '${continentPin}' is switched off by the ac/a!c entries `
        + 'alongside it, as it was at install time; the other entries decide alone.',
      );
    } else {
      pins.push(continentPinTerm(continentPin, warnings));
    }
  }

  // null is the universal list: no ac entries at all, or an acALL that every
  // location satisfies. Narrowing it by a pin yields the pin. An allow list
  // whose every entry was dropped is empty, not null: install time keeps
  // comparing the entries it could not read and places the app nowhere, and
  // `Placement` reads an empty list the same way.
  let narrowed = allowEverywhere || !hasAllowEntries ? null : allow;
  for (const pin of pins) {
    narrowed = pin === NOWHERE ? [] : narrowBy(narrowed, pin);
  }

  return {
    geoAllow: narrowed,
    geoDeny: deny.length > 0 ? deny : null,
    warnings,
    unresolved,
  };
}

/** @type {ReadonlySet<string|undefined>} */
const CONTINENT_CODES = new Set(['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA']);

/**
 * @param {string|undefined} value
 * @returns {value is GeoEntry['continent']}
 */
function isContinentCode(value) {
  return CONTINENT_CODES.has(value);
}


// The published iplocation table's own region vocabulary: a full ISO 3166-2
// code belonging to the country the entry already named. Install time accepts
// this shape directly, which is why the converter has to as well.
const TABLE_REGION = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;

/**
 * The region slot as a full ISO 3166-2 code, or null when it names none.
 *
 * Two vocabularies reach this slot and install time resolves both: a code the
 * legacy spec already carries (`FI-18`), and an ip-api regionName that only the
 * published region table can spell (`Uusimaa`). Codes are read here; names go
 * to the resolver the caller registered, and without one there is no second
 * opinion to fall back on — the answer is null and the caller refuses.
 *
 * A code counts only when it belongs to the country the entry named, which is
 * the same relationship v9 enforces in validateSemantics and install time
 * enforces in its own table-region check. A name may contain the separator, so
 * the whole tail is joined before lookup; a code cannot, so only the first part
 * is tested.
 *
 * @param {string[]} tailParts - The entry's parts from the region slot onward
 * @param {string} country - The ISO 3166-1 country already parsed from the entry
 * @returns {string|null}
 */
function resolveRegionCode(tailParts, country) {
  const head = tailParts[0] ?? '';
  if (TABLE_REGION.test(head) && head.slice(0, 2) === country) return head;
  const code = regionCodeFor(country, tailParts.join('_'));
  return typeof code === 'string' && code.startsWith(`${country}-`) ? code : null;
}


/**
 * A forbidden entry as a v9 geoDeny entry, or null when it bans nothing.
 *
 * Deny is not the mirror of allow. Install time compares a forbidden entry whole
 * against a node's own location, so `<CONT>_ALL` asks for a node whose country
 * is the literal string `ALL` and a `_NONE` placeholder asks for a region no
 * node reports: both ban NOTHING there. Stripping the placeholder and keeping
 * what surrounds it — which is correct for an allow, where `<CONT>_ALL` really
 * does admit the continent — turns each into a real ban the app never had:
 * a!cEU_ALL into a ban on Europe, a!cEU_DE_NONE into a ban on Germany.
 *
 * A region name the vocabulary cannot spell is different. A released node also
 * compares a ban against the region name it reports for itself, so such a ban
 * can fire there; a v9 placement carries only a region code, so the ban cannot
 * be carried and is dropped, reported as unresolved for the owner to restate.
 * Until they do, the app is placeable on nodes the ban meant to exclude.
 *
 * Every shape that cannot be carried is dropped rather than narrowed to the
 * continent or country it happens to mention: an invented ban can strand an app
 * with nowhere to run, and the owner never asked for that either.
 *
 * @param {string[]} parts - The entry's `_`-separated parts, unstripped
 * @param {string} entry - The original DSL string, for warnings
 * @param {string[]} warnings - Collected warnings, appended to
 * @param {UnresolvedRegion[]} unresolved - Entries to restate, appended to
 * @returns {GeoEntry|null}
 */
function convertDenyEntry(parts, entry, warnings, unresolved) {
  const [continent] = parts;
  if (continent === 'ALL') {
    warnings.push(`'${entry}' would deny every location and was never honored at install time; dropped`);
    return null;
  }
  if (!isContinentCode(continent)) {
    warnings.push(`'${entry}' names no known continent; dropped`);
    return null;
  }
  if (parts.length === 1) return { continent };

  const country = present(parts[1], "a geolocation entry's country");
  if (!/^[A-Z]{2}$/.test(country)) {
    // Covers ALL and NONE in the country slot as well as a malformed name:
    // none of them matched a node at install time, and a ban that could not be
    // proven must not widen to the continent.
    warnings.push(
      `'${entry}' names no valid country, so it banned nothing at install time; `
      + `dropped rather than widened to all of ${continent}.`,
    );
    return null;
  }
  if (parts.length === 2) return { continent, country };

  const slot = parts.slice(2).join('_');
  if (slot === 'NONE' || slot === 'ALL') {
    // A placeholder is not a region that failed to resolve — it names none at
    // all, and install time bans nothing for it. Dropping is the faithful
    // answer, not a guess, so it is not reported as unresolved.
    warnings.push(
      `'${entry}' names no region, so it banned nothing at install time; `
      + `dropped rather than widened to all of ${country}.`,
    );
    return null;
  }
  const region = resolveRegionCode(parts.slice(2), country);
  if (!region) {
    unresolved.push({
      entry, list: 'deny', country, region: slot,
    });
    return null;
  }
  return { continent, country, region };
}

/**
 * A pin no location can satisfy. Distinct from a pin that was dropped: install
 * time compares the pin against every node and refuses them all, so the app is
 * placeable nowhere, and a converter that returned "unconstrained" here would
 * turn the most restrictive spec there is into the most permissive.
 */
const NOWHERE = Symbol('nowhere');

/**
 * One level of two allow terms met: the level either names, or null when
 * both name it and differ.
 * @template {string} L
 * @param {L|undefined} a
 * @param {L|undefined} b
 * @returns {L|undefined|null}
 */
function meet(a, b) {
  if (a !== undefined && b !== undefined && a !== b) return null;
  return a !== undefined ? a : b;
}

/**
 * The intersection of two allow terms, or null when no location satisfies
 * both. Locations are a hierarchy and no level in it is special: where both
 * terms name a level they must agree, and where one is silent the other
 * stands. A continent term meeting a country term therefore narrows to the
 * country by the same rule that narrows a country term to a region.
 * @param {GeoEntry} a
 * @param {GeoEntry} b
 * @returns {GeoEntry|null}
 */
function intersectTerms(a, b) {
  if (a.continent !== b.continent) return null;
  const country = meet(a.country, b.country);
  const region = meet(a.region, b.region);
  if (country === null || region === null) return null;
  // Ordered coarse to fine, which is also the key order every other allow
  // entry is built in and the one the content hash covers.
  return {
    continent: a.continent,
    ...(country === undefined ? {} : { country }),
    ...(region === undefined ? {} : { region }),
  };
}

/**
 * AND a pin into an allow list: intersect it with every term and keep what
 * survives. `null` is the universal list, which the pin alone then describes.
 * An empty result is the honest answer and is returned as such — the pin
 * contradicts every alternative the list offered.
 * @param {GeoEntry[]|null} list
 * @param {GeoEntry} pin
 * @returns {GeoEntry[]}
 */
function narrowBy(list, pin) {
  if (list === null) return [pin];
  return list.map((term) => intersectTerms(term, pin)).filter((term) => term !== null);
}

/**
 * An oldest-style bCOUNTRY pin as an allow term. Install time compares only
 * the country, so the continent derived here can only refuse a node install
 * time would have taken — the safe direction — and a term without one would
 * match nothing at all.
 * @param {string} entry - the `b<COUNTRY>` pin
 * @param {string[]} warnings - Collected warnings, appended to
 * @returns {GeoEntry|typeof NOWHERE}
 */
function countryPinTerm(entry, warnings) {
  const country = entry.slice(1);
  const continent = Object.hasOwn(COUNTRY_CONTINENTS, country) ? COUNTRY_CONTINENTS[country] : undefined;
  if (!continent) {
    warnings.push(
      `Legacy country pin '${entry}' names no known country, so install time matched no node `
      + 'against it; the app is placeable nowhere.',
    );
    return NOWHERE;
  }
  return { continent, country };
}

/**
 * An oldest-style aCONTINENT pin as an allow term.
 * @param {string} entry - the `a<CONTINENT>` pin
 * @param {string[]} warnings - Collected warnings, appended to
 * @returns {GeoEntry|typeof NOWHERE}
 */
function continentPinTerm(entry, warnings) {
  const continent = entry.slice(1);
  if (!isContinentCode(continent)) {
    warnings.push(
      `Legacy continent pin '${entry}' names no known continent, so install time matched no node `
      + 'against it; the app is placeable nowhere.',
    );
    return NOWHERE;
  }
  return { continent };
}

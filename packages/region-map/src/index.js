import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The region vocabulary a legacy geolocation string is read through.
 *
 * A legacy spec names its regions by name — English exonyms and informal short
 * forms, `Uusimaa`, `Bavaria` — and v9 carries ISO 3166-2 codes. Only this table
 * connects the two.
 *
 * It lives here because it is static: DB-IP's region names and the other
 * spellings nodes report, paired with their ISO 3166-2 codes. A region's NAME
 * changes far more rarely than the addresses sitting in it.
 */
const MAP = JSON.parse(readFileSync(
  fileURLToPath(new URL('../data/region-map.json', import.meta.url)),
  'utf8',
));

/**
 * The ISO 3166-2 code for a region name within a country.
 *
 * Null when the pair is not in the vocabulary, an ordinary answer: the caller
 * decides. A name mapped wrongly would be worse than one not mapped at all — it
 * would answer.
 *
 * @param {string} countryCode - ISO 3166-1 alpha-2, e.g. `FI`
 * @param {string} regionName - the name as a legacy spec spells it, e.g. `Uusimaa`
 * @returns {string|null} e.g. `FI-18`
 */
export function regionCodeFor(countryCode, regionName) {
  if (typeof countryCode !== 'string' || typeof regionName !== 'string') return null;
  const code = MAP[`${countryCode}|${regionName}`];
  return code === undefined ? null : code;
}

/**
 * The vocabulary itself, keyed `COUNTRY|Region Name`.
 *
 * Exported for consumers that apply the same table to other data, and for a
 * test that wants to measure the vocabulary rather than consult it.
 *
 * @returns {Object<string, string>} a copy; the table is not the caller's to edit
 */
export function regionMap() {
  return { ...MAP };
}

/** @returns {number} how many pairs the vocabulary carries */
export function regionCount() {
  return Object.keys(MAP).length;
}

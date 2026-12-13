import { readFileSync } from 'node:fs';
import { CliError } from './errors.js';
import { readJson } from './io.js';
import { loadSpecTolerant, requireSpec, assertReadable } from './specHelpers.js';

/**
 * Example commodity rates and feature fees in satoshis. Order-of-magnitude
 * realistic but NOT authoritative — authoritative values come from on-chain
 * price messages at runtime. Used as defaults for `policy price` so users
 * can see a non-zero breakdown without supplying a rate file.
 */
export const EXAMPLE_RATES = Object.freeze({
  cpuRate: 300000,
  memoryRate: 100000,
  storageRate: 40000,
  minPrice: 1000000,
  stdPortRate: 0,
  premPortRate: 40000000,
  staticIpRate: 40000000,
});

export const EXAMPLE_FEES = Object.freeze({
  httpLbFee: 20000000,
  tcpLbFee: 100000000,
  customDomainRate: 5000000,
  managedCertRate: 10000000,
  backendTlsFee: 20000000,
  stickySessionFee: 0,
  dataCenterFee: 50000000,
  geoRestrictFee: 10000000,
  encryptedSpecFee: 0,
  gracefulShutdownFee: 0,
  preStopFee: 0,
  telemetryFee: 0,
  meshFee: 0,
  contentBlobsFee: 0,
  dnsLbFee: 0,
  syncFee: 0,
});

/**
 * Format a satoshi integer as a FLUX decimal with 8 places. Avoids floating-point:
 * integer division for the whole part, integer modulo for the fractional part.
 * @param {number} satoshis
 * @returns {string}
 */
export function formatFlux(satoshis) {
  const negative = satoshis < 0;
  const abs = negative ? -satoshis : satoshis;
  const whole = Math.floor(abs / 1e8);
  const frac = (abs - whole * 1e8).toString().padStart(8, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

/**
 * Format a microdollar integer as a USD amount.
 *
 * The pricing engine works in microdollars (USD × 10^6) and converts only the final
 * total to FLUX satoshis. Every subtotal, rate and gross figure is therefore USD, and
 * passing one through formatFlux would divide it by 10^8 and label the result FLUX —
 * a number wrong by two orders of magnitude AND in the wrong currency.
 *
 * @param {number} microdollars
 * @returns {string}
 */
export function formatUsd(microdollars) {
  const negative = microdollars < 0;
  const abs = negative ? -microdollars : microdollars;
  const whole = Math.floor(abs / 1e6);
  const frac = (abs - whole * 1e6).toString().padStart(6, '0').slice(0, 2);
  return `${negative ? '-' : ''}$${whole}.${frac}`;
}

/**
 * Convert "loadBalancing,gracefulShutdown" to
 * {loadBalancing: true, gracefulShutdown: true}.
 * @param {string} str
 * @returns {object}
 */
export function parseGrantsList(str) {
  if (!str || str.trim() === '') return {};
  const out = {};
  for (const name of str.split(',')) {
    const trimmed = name.trim();
    if (trimmed) out[trimmed] = true;
  }
  return out;
}

/**
 * Read a spec file, parse it, ensure it is a readable v9 spec, and report
 * whether the app is encrypted.
 *
 * The spec is the constructed one: pricing, entitlements and the free-update
 * rules read it through its own objects (a named replica's effective ports,
 * its Placement), which a serialized form does not carry.
 *
 * The walkers require the encryption answer explicitly — encryption carries its
 * own fee, so it cannot be inferred from the spec body, and extractPricingInputs
 * rejects a call that omits it rather than guessing. Reading it here keeps the
 * one place that loads a spec as the one place that knows what kind of spec it is.
 *
 * @param {string} [file]
 * @param {import('@runonflux/flux-spec').Chain} chain - the chain the spec is on
 * @param {import('./output.js').Writer} w
 * @returns {{spec: object, isEncrypted: boolean}}
 */
export function loadV9Spec(file, chain, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, chain);
  } catch (e) {
    throw new CliError(`Error loading spec: ${e.message}`, { prefix: false });
  }
  if (spec.version !== 9) {
    throw new CliError(`policy commands require a v9 spec, got v${spec.version}`, {
      detail: 'Use "flux-spec spec convert" to upgrade a legacy spec to v9 first.',
    });
  }
  // Pricing walks the components — ports, resources, features — none of which a
  // sealed container carries. The cleartext resources summary rides alongside,
  // but it is an aggregate: it cannot answer per-port or per-feature pricing, so
  // a partial answer here would be a wrong bill rather than a smaller one.
  assertReadable(spec, 'price');
  return { spec, isEncrypted: spec.isEncrypted === true };
}

/**
 * Load a JSON object of rates/fees, or the built-in fallback when no path was given.
 * @param {string} [path]
 * @param {object} fallback
 * @returns {object}
 */
export function loadOptionalRatesFile(path, fallback, what = 'rates file') {
  if (!path) return fallback;
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${what} must contain a JSON object`);
    }
    return parsed;
  } catch (e) {
    throw new CliError(`Error loading ${what} "${path}": ${e.message}`, { prefix: false });
  }
}

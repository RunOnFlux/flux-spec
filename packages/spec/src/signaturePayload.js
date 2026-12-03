/**
 * Signature payload builders — the exact strings a wallet signs for an app
 * event. Pure string construction with no crypto, so they live in the
 * isomorphic spec package: the signer (browser frontend) and the verifier
 * (Node backend) must produce byte-identical payloads from a single shared
 * source of truth.
 */

/**
 * Construct the signature payload for a legacy app event (v1-v8).
 *
 * The signed message is: type + appEventVersion + JSON.stringify(formattedSpec) + timestamp
 *
 * No separators, no hashing before signing — this is the raw string that gets
 * passed to the wallet for signing.
 *
 * @param {string} type - "fluxappregister" or "fluxappupdate" (or "zelapp*" for v1)
 * @param {number} appEventVersion - Always 1 for v1-v8 specs
 * @param {Record<string, unknown>} formattedSpec - The spec as a plain object in correct field order
 * @param {number} timestamp - Milliseconds since epoch
 * @returns {string}
 */
export function buildSignaturePayload(type, appEventVersion, formattedSpec, timestamp) {
  // consensus: legacy-signature-payload
  return type + appEventVersion + JSON.stringify(formattedSpec) + timestamp;
}

/**
 * The domain and separator a v9 app event is signed over. Same form as the
 * quorum-grant envelopes, the node-down verdicts and the peer sync requests:
 * the domain keeps a signature over one protocol's message from reading as
 * another's, and the separator puts the field boundaries in the encoding
 * rather than in the values.
 */
export const APP_EVENT_SIG_DOMAIN = 'fluxappevent';
export const APP_EVENT_SIG_SEPARATOR = '|';

/**
 * Construct the signature payload for a v9 app event (v2 message format).
 *
 * The signed message is:
 *   `fluxappevent-<type>:<appEventVersion>|<contentHash>|<timestamp>|<extend>`
 *
 * Unlike v1 which signs JSON.stringify(spec), v2 signs the contentHash. This
 * decouples the signature from serialization format. The extend flag is always
 * present — registration always has extend=true (paying for TTL), updates use
 * true (config + time) or false (config only).
 *
 * With the domain and separators, one payload names one tuple: without them
 * ("fluxappupdate", 21) and ("fluxappupdate2", 1) would build the same bytes.
 *
 * `extend` is a boolean here and nothing else: a string "0" coerced by
 * truthiness would sign as an extension that `assessV2Renewal`, comparing
 * strictly, reads as none.
 *
 * @param {string} type - "fluxappregister" or "fluxappupdate"
 * @param {number} appEventVersion - Always 2 for v9 specs
 * @param {string} contentHash - SHA-256 hex digest of the canonical spec
 * @param {number} timestamp - Milliseconds since epoch
 * @param {boolean} extend - True = paying for TTL, false = config only
 * @returns {string}
 * @throws {TypeError} when a field cannot be encoded unambiguously
 */
export function buildSignaturePayloadV2(type, appEventVersion, contentHash, timestamp, extend) {
  if (typeof extend !== 'boolean') {
    throw new TypeError(`buildSignaturePayloadV2: extend must be a boolean, got ${typeof extend}`);
  }
  // The encoding has two boundaries: `:` between the type and the version, and
  // the separator between the fields. Each is guarded on the values it bounds,
  // and the version is an integer, so one payload names one tuple.
  if (typeof type !== 'string' || type.includes(':')) {
    throw new TypeError('buildSignaturePayloadV2: type must be a string without ":"');
  }
  if (!Number.isInteger(appEventVersion) || appEventVersion < 0) {
    throw new TypeError(`buildSignaturePayloadV2: appEventVersion must be a non-negative integer, got ${appEventVersion}`);
  }
  const fields = [appEventVersion, contentHash, timestamp, extend ? '1' : '0'];
  for (const field of [type, ...fields]) {
    if (String(field).includes(APP_EVENT_SIG_SEPARATOR)) {
      throw new TypeError(`buildSignaturePayloadV2: a field contains ${APP_EVENT_SIG_SEPARATOR}`);
    }
  }
  return `${APP_EVENT_SIG_DOMAIN}-${type}:${fields.join(APP_EVENT_SIG_SEPARATOR)}`;
}

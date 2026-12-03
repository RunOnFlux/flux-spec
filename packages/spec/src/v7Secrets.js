import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { base64ToBytes } from './bytes.js';
import { CODES } from './errorCodes.js';

/**
 * A v7 app's component secrets and repository credentials (`repoauth`) are
 * each a PGP message the owner sealed for the nodes, which decrypt it for that
 * app alone. The same message must not serve two apps, and one another owner
 * used before must not be claimed by a newcomer. An update keeps what its own
 * app carries now, whoever it names as owner: a transfer changes the owner and
 * not the message, and the app's own earlier messages name the owner who
 * sealed it. An owner's apps may share their repository credentials.
 *
 * The library cannot see the chain; the node supplies the uses: `live`, what
 * every listed app carries now, and `earlier`, every use in the stored
 * messages. One function serves the submission door and the decider.
 */

/**
 * A use of a sealed field by an app: what the app carries, or carried.
 * @typedef {object} SealedFieldUse
 * @property {string} [appName] - the app carrying it; every live use names one
 * @property {string} owner - the owner of that app when it carried it
 * @property {string} [secrets]
 * @property {string} [repoauth]
 */

/**
 * A submission carrying a sealed field.
 * @typedef {object} SealedFieldSubmission
 * @property {string} appName
 * @property {string} owner - the owner the submission names
 * @property {string} [componentName]
 * @property {boolean} isRegistration
 * @property {string} [secrets]
 * @property {string} [repoauth]
 */

/**
 * One spelling of a PGP message: no whitespace, no escaped newlines.
 *
 * @param {?string} [pgpMessage]
 * @returns {string} '' when there is none
 */
export function normalizePgpSecret(pgpMessage) {
  if (!pgpMessage) return '';
  return pgpMessage.replace(/\s+/g, '').replace(/\\n/g, '').trim();
}

// The packets holding a message's encrypted data: symmetrically encrypted,
// integrity protected, and AEAD encrypted data.
const ENCRYPTED_DATA_TAGS = new Set([9, 18, 20]);

/**
 * The binary message inside an armored PGP message, or null.
 *
 * @param {string} armored
 * @returns {?Uint8Array}
 */
function dearmor(armored) {
  const lines = armored.replace(/\\n/g, '\n').replace(/\r/g, '').split('\n').map((line) => line.trim());
  const begin = lines.findIndex((line) => line.startsWith('-----BEGIN PGP MESSAGE'));
  if (begin === -1) return null;
  let i = begin + 1;
  while (i < lines.length && lines[i] && lines[i].includes(': ')) i += 1;
  /** @type {string[]} */
  const body = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('-----END') || /^=[A-Za-z0-9+/]{4}$/.test(line)) break;
    if (line) body.push(line);
  }
  try {
    return base64ToBytes(body.join(''));
  } catch {
    return null;
  }
}

/**
 * Each packet of a binary PGP message as {tag, body}; throws on a malformed one.
 *
 * @param {Uint8Array} data
 * @returns {Array<{tag: number, body: Uint8Array}>}
 */
function packetsOf(data) {
  /** @type {Array<{tag: number, body: Uint8Array}>} */
  const packets = [];
  let p = 0;
  const take = (/** @type {number} */ n) => {
    if (p + n > data.length) throw new Error('truncated packet');
    const out = data.subarray(p, p + n);
    p += n;
    return out;
  };
  const number = (/** @type {number} */ width) => take(width).reduce((value, byte) => (value * 256) + byte, 0);
  while (p < data.length) {
    const header = number(1);
    if (!(header & 0x80)) throw new Error('not a packet');
    /** @type {Uint8Array[]} */
    const chunks = [];
    /** @type {number} */
    let tag;
    if (header & 0x40) {
      tag = header & 0x3f;
      for (;;) {
        const first = number(1);
        if (first < 192) { chunks.push(take(first)); break; }
        if (first < 224) { chunks.push(take(((first - 192) << 8) + number(1) + 192)); break; }
        if (first === 255) { chunks.push(take(number(4))); break; }
        chunks.push(take(1 << (first & 0x1f)));
      }
    } else {
      tag = (header >> 2) & 0x0f;
      const lengthType = header & 3;
      chunks.push(take(lengthType === 3 ? data.length - p : number([1, 2, 4][lengthType])));
    }
    const body = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
    chunks.reduce((at, chunk) => { body.set(chunk, at); return at + chunk.length; }, 0);
    packets.push({ tag, body });
  }
  return packets;
}

/**
 * What identifies a PGP message, however it is written down: the hash of its
 * encrypted data, which is random per encryption. Its armor (header lines, the
 * checksum line, line breaks) and the packets that wrap the session key for a
 * recipient are left out, as a copy may change any of them and decrypt the
 * same. A value that is not a PGP message is identified by its spelling.
 * @param {?string} [armored]
 * @returns {string} '' when there is nothing
 */
export function pgpPayloadFingerprint(armored) {
  if (!armored || typeof armored !== 'string') return '';
  const data = dearmor(armored);
  if (data) {
    try {
      const encrypted = packetsOf(data).filter(({ tag }) => ENCRYPTED_DATA_TAGS.has(tag));
      if (encrypted.length) {
        const total = encrypted.reduce((n, { body }) => n + 1 + body.length, 0);
        const bytes = new Uint8Array(total);
        encrypted.reduce((at, { tag, body }) => {
          bytes[at] = tag;
          bytes.set(body, at + 1);
          return at + 1 + body.length;
        }, 0);
        return `pgp:${bytesToHex(sha256(bytes))}`;
      }
    } catch {
      // not a readable PGP message: its spelling identifies it
    }
  }
  return `text:${normalizePgpSecret(armored)}`;
}

/**
 * Why a sealed component field a submission carries is refused, or null.
 * @param {'secrets'|'repoauth'} field
 * @param {SealedFieldSubmission} submission
 * @param {{live?: SealedFieldUse[], earlier?: SealedFieldUse[]}} uses each entry carrying `field`
 * @param {boolean} ownerMayReuse whether another app of the same owner may carry it
 * @returns {?{code: string, message: string, meta: Record<string, unknown>}}
 */
function sealedFieldRefusal(field, submission, uses, ownerMayReuse) {
  const wanted = pgpPayloadFingerprint(submission[field]);
  if (!wanted) return null;
  const component = submission.componentName ?? '';
  const same = (/** @type {SealedFieldUse} */ entry) => pgpPayloadFingerprint(entry[field]) === wanted;
  const counts = (/** @type {SealedFieldUse} */ entry) => !(ownerMayReuse && entry.owner === submission.owner);

  const live = (uses.live || []).filter(same);
  if (submission.isRegistration) {
    const taken = live.find(counts);
    if (taken) {
      return {
        code: CODES.DUPLICATE_VALUE,
        message: `component '${component}' ${field} are already in use by app '${taken.appName}'`,
        meta: { reason: 'live', appName: taken.appName },
      };
    }
  } else if (live.some((entry) => entry.appName === submission.appName)) {
    return null;
  } else {
    const elsewhere = live.find((entry) => entry.appName !== submission.appName && counts(entry));
    if (elsewhere) {
      return {
        code: CODES.DUPLICATE_VALUE,
        message: `component '${component}' ${field} are already in use by app '${elsewhere.appName}'`,
        meta: { reason: 'live', appName: elsewhere.appName },
      };
    }
  }

  const anotherOwner = (uses.earlier || []).find((entry) => same(entry) && entry.owner !== submission.owner);
  if (anotherOwner) {
    return {
      code: CODES.DUPLICATE_VALUE,
      message: `component '${component}' ${field} were used before by another owner`,
      meta: { reason: 'earlier-owner', owner: anotherOwner.owner },
    };
  }
  return null;
}

/**
 * Why the secrets a submission carries are refused, or null when they stand.
 *
 * @param {SealedFieldSubmission & {secrets: string}} submission
 * @param {{live: Array<SealedFieldUse & {appName: string, secrets: string}>, earlier: Array<SealedFieldUse & {secrets: string}>}} uses
 * @returns {?{code: string, message: string, meta: Record<string, unknown>}}
 */
export function v7SecretsRefusal(submission, uses) {
  return sealedFieldRefusal('secrets', submission, uses, false);
}

/**
 * Why the repository credentials a submission carries are refused, or null: as
 * the secrets, except that the owner's other apps may carry the same.
 *
 * @param {SealedFieldSubmission & {repoauth: string}} submission
 * @param {{live: Array<SealedFieldUse & {appName: string, repoauth: string}>, earlier: Array<SealedFieldUse & {repoauth: string}>}} uses
 * @returns {?{code: string, message: string, meta: Record<string, unknown>}}
 */
export function v7RepoauthRefusal(submission, uses) {
  return sealedFieldRefusal('repoauth', submission, uses, true);
}

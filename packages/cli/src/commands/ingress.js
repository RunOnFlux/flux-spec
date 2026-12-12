import { readFileSync } from 'node:fs';
import { IngressAttestation, verifySignature } from '@runonflux/flux-spec-backend';
import { X25519SealProvider } from '@runonflux/flux-spec-crypto';
import { CliError } from '../errors.js';
import { readJson } from '../io.js';
import {
  dim, green, red, cyan, pretty,
} from '../output.js';

/**
 * Generate a fluxteam ingress sealing keypair and print, ready to copy-paste, the keyring
 * entry (private half — keep offline) and the two FluxOS source constants (public half —
 * nodes seal to it). Run on an offline machine.
 *
 * @param {{kid: string, json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export async function ingressKeygen(opts, w) {
  const { kid } = opts;
  const { publicKey, privateKey } = await new X25519SealProvider().generateKeypair();
  const pub = Buffer.from(publicKey).toString('base64');
  const priv = Buffer.from(privateKey).toString('base64');

  if (opts.json) {
    w.json({
      kid, alg: 'x25519', pub, priv,
    });
    return;
  }

  w.hr('Ingress sealing keypair generated');
  w.label('Key id', cyan(kid));
  w.label('Public', pub);
  w.label('Private', `${red(priv)}  ${dim('← KEEP OFFLINE; never commit, never put on a node')}`);

  w.hr('1) Keyring entry (private half) — add under "keys" in your fluxteam keyring.json');
  w.out(`  ${JSON.stringify({ [kid]: { alg: 'x25519', pub, priv } }, null, 2).replace(/\n/g, '\n  ')}`);

  w.hr('2) FluxOS source (public half) — ZelBack/src/services/utils/ingressEncryptionKey.js');
  w.out(`  const DEFAULT_INGRESS_ENCRYPTION_KID = '${kid}';`);
  w.out(`  const DEFAULT_INGRESS_ENCRYPTION_PUBKEY = '${pub}';`);

  w.hr('Then');
  w.out(`  ${dim('Ship a FluxOS release with the new public key. Nodes seal to it once')}`);
  w.out(`  ${dim('adopted; retain every private key (by kid) to decrypt historical records.')}`);
}

// Load a kid-indexed fluxteam keyring into { kid -> 32-byte x25519 private key }.
// Private keys live only with fluxteam; this tool runs off any node.
function loadIngressKeyring(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new CliError(`cannot read keyring "${path}": ${e.message}`);
  }
  const keys = parsed.keys || parsed;
  const privByKid = {};
  for (const [kid, entry] of Object.entries(keys)) {
    const b64 = typeof entry === 'string' ? entry : entry.priv;
    if (!b64) continue;
    const raw = new Uint8Array(Buffer.from(b64, 'base64'));
    if (raw.length !== 32) {
      throw new CliError(`keyring private key for "${kid}" is not 32 bytes`);
    }
    privByKid[kid] = raw;
  }
  return privByKid;
}

// Accept a single record, an array, a FluxOS API response ({ data: [...] }), or
// the byapp response — groups of { hash, type, timestamp, attestations: [...] } —
// which are flattened to their records with the message context attached.
function normalizeIngressRecords(blob) {
  const list = blob && blob.data ? blob.data : blob;
  const items = Array.isArray(list) ? list : [list];
  const records = [];
  for (const item of items) {
    if (item && Array.isArray(item.attestations)) {
      for (const rec of item.attestations) {
        records.push({ ...rec, messageType: item.type, messageTimestamp: item.timestamp });
      }
    } else {
      records.push(item);
    }
  }
  return records;
}

// The record's node, hash and signature verdict come from the signed record; the
// sealed note contributes only what it was sealed to carry, and a note that
// carries anything else is reported as a failure, not read.
async function decryptIngressRecord(record, privByKid) {
  const kid = record && record.sealed && record.sealed.kid;
  const out = {
    hash: record && record.hash, node: record && record.node, observedAt: record && record.observedAt, kid,
  };
  if (record && record.messageType) out.messageType = record.messageType;

  let attestation;
  try {
    attestation = IngressAttestation.deserialize(record);
  } catch (e) {
    out.signatureValid = false;
    out.error = `not an ingress attestation: ${e.message}`;
    return out;
  }
  out.signatureValid = await attestation.verify(verifySignature);

  const priv = privByKid[kid];
  if (!priv) {
    out.error = `no private key in keyring for kid "${kid}"`;
    return out;
  }
  try {
    const note = await attestation.open(priv, { provider: new X25519SealProvider() });
    out.observed = note.observed;
    out.asserted = note.asserted;
  } catch (e) {
    out.error = `sealed note refused: ${e.message}`;
  }
  return out;
}

/**
 * Decrypt the sealed source of fluxteam-fetched ingress attestations.
 * @param {string} [file] - JSON attestation record(s) or API response, or stdin when omitted
 * @param {{keyring: string, json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export async function ingressDecrypt(file, opts, w) {
  const privByKid = loadIngressKeyring(opts.keyring);
  const blob = readJson(file, w);
  const records = normalizeIngressRecords(blob);

  const results = await Promise.all(records.map((record) => decryptIngressRecord(record, privByKid)));
  const anyFailed = results.some((r) => r.error || r.signatureValid === false);

  if (opts.json) {
    w.json(results);
  } else {
    for (const r of results) {
      w.hr(`Attestation ${r.hash ? `${r.hash.slice(0, 16)}…` : '(no hash)'}`);
      w.label('Hash', r.hash);
      if (r.messageType) w.label('Message', r.messageType);
      w.label('Ingress node', r.node);
      if (r.observedAt) w.label('Observed at', `${r.observedAt} (${new Date(r.observedAt).toISOString()})`);
      w.label('Key id', r.kid);
      w.label('Signature', r.signatureValid ? green('valid') : red('invalid'));
      if (r.error) {
        w.label('Source', red(r.error));
      } else {
        w.label('Observed', pretty(r.observed));
        w.label('Asserted', pretty(r.asserted));
      }
    }
  }

  // Every record reported its own outcome above, so this only carries the exit status —
  // a caller batching attestations must not read a zero status as "all of these are good".
  if (anyFailed) {
    throw new CliError('one or more attestations failed to verify or decrypt', { quiet: true });
  }
}

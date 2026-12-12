import {
  SignedAppEventLegacy, ConfirmedAppEventLegacy, SignedAppEvent, ConfirmedAppEvent, verifySignature, authorizeAppEvent,
} from '@runonflux/flux-spec-backend';
import { CliError } from '../errors.js';
import { readJson } from '../io.js';
import {
  dim, bold, green, red, yellow, cyan,
} from '../output.js';
import { rethrowAsLoadFailure, requireCanonical } from '../specHelpers.js';

/** Reject input that is a spec, when an event envelope was wanted. */
function requireEvent(blob) {
  if (!blob.appSpecifications && !blob.zelAppSpecifications) {
    throw new CliError('this looks like a spec, not an event. Use "flux-spec spec" instead.');
  }
}

const UNCHECKED_UPDATE = 'an update is authorised by the owner on record and the signers in force at its height; pass --previous-owner, and --height for an unconfirmed message';

/**
 * Whether the event was signed by a party entitled to make it. An update's
 * authority is the owner on record, which only the caller can supply, and the
 * signers in force at its height (its own once confirmed, else `--height`);
 * without both the answer is
 * `authority: 'unchecked'` and `valid: false`, never a check against the owner
 * the update itself names.
 *
 * @param {Object} event
 * @param {{previousOwner?: string, height?: string, signer?: string[]}} opts
 * @returns {Promise<{valid: boolean, signer: string|null, authority: string[]|'unchecked'}>}
 */
async function authorityOf(event, opts) {
  const height = event.height ?? (opts.height === undefined ? null : Number(opts.height));
  if (event.isUpdate && (!opts.previousOwner || height === null)) {
    return { valid: false, signer: null, authority: 'unchecked' };
  }
  return authorizeAppEvent(event, {
    verifyFn: verifySignature,
    previousState: opts.previousOwner ? { owner: opts.previousOwner } : null,
    height: height ?? undefined,
    extraSigners: opts.signer ?? [],
  });
}

/** Load a blob as the event envelope its spec version and confirmation state call for, on a chain. */
function loadEvent(blob, chain) {
  const specBlob = blob.appSpecifications || blob.zelAppSpecifications;
  if (specBlob.version >= 9) {
    if (blob.txid != null) {
      return ConfirmedAppEvent.deserialize(blob, { chain });
    }
    return SignedAppEvent.deserialize(blob, { chain });
  }
  if (blob.txid != null) {
    return ConfirmedAppEventLegacy.deserialize(blob, { chain });
  }
  return SignedAppEventLegacy.deserialize(blob, { chain });
}

/**
 * Show event info, spec, hash verification, and signature verification.
 * @param {string} [file] - JSON event file, or stdin when omitted
 * @param {{previousOwner?: string, height?: string, json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export async function eventInspect(file, opts, w) {
  const blob = readJson(file, w);
  requireEvent(blob);
  let event;
  try {
    event = loadEvent(blob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading event');
  }

  const spec = event.spec;
  const sealed = spec.sealed;

  const hashResult = event.verifyHash();
  const sigResult = await authorityOf(event, opts);

  if (opts.json) {
    w.json({
      type: event.isRegistration ? 'register' : 'update',
      eventVersion: event.version,
      height: event.height,
      timestamp: event.timestamp,
      txid: event.txid || null,
      valueSat: event.valueSat ?? null,
      spec: {
        version: spec.version,
        name: spec.name,
        owner: spec.owner,
        description: spec.description,
        instances: spec.instances,
        encrypted: sealed,
      },
      hash: { messageHash: event.hash, valid: hashResult.valid },
      contentHash: event.contentHash || null,
      signature: { valid: sigResult.valid, signer: sigResult.signer || null, authority: sigResult.authority },
      canonical: spec.toCanonical(),
    });
    return;
  }

  w.hr('Event Info');
  w.label('Type', event.isRegistration ? green('register') : cyan('update'));
  w.label('Event Version', String(event.version));
  w.label('Height', event.height != null ? String(event.height) : dim('(unconfirmed)'));
  w.label('Timestamp', `${event.timestamp} (${new Date(event.timestamp).toISOString()})`);
  if (event.txid) w.label('TxID', event.txid);
  if (event.valueSat != null) w.label('Value', `${event.valueSat} sat`);

  w.hr('Spec Info');
  w.label('Version', cyan(`v${spec.version}`));
  w.label('Name', bold(spec.name));
  w.label('Owner', spec.owner);
  w.label('Description', spec.description);
  w.label('Instances', String(spec.instances));
  if (sealed) {
    w.label('Encrypted', yellow('yes (components/contacts require decryption)'));
  }

  w.hr('Hashes');
  w.label('Message Hash', event.hash);
  w.label('Hash Valid', hashResult.valid ? green('yes') : red('no'));
  if (event.contentHash) {
    w.label('Content Hash', event.contentHash);
  }

  w.hr('Signature');
  w.label('Signature', dim(event.signature?.slice(0, 40) + '...'));
  if (sigResult.authority === 'unchecked') {
    w.label('Signature Valid', yellow(`not checked — ${UNCHECKED_UPDATE}`));
  } else if (sigResult.valid) {
    w.label('Signature Valid', green(`yes (${sigResult.signer})`));
  } else {
    w.label('Signature Valid', red(`no (tried: ${sigResult.authority.join(', ')})`));
  }

  w.hr('Canonical Spec');
  const canonical = spec.toCanonical();
  if (canonical) {
    w.dump(canonical);
  } else {
    w.out(`  ${dim('unavailable while sealed — the canonical form is over the cleartext')}`);
  }
}

/**
 * Verify hash and signature.
 * @param {string} [file] - JSON event file, or stdin when omitted
 * @param {{previousOwner?: string, height?: string, signer?: string[], json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export async function eventVerify(file, opts, w) {
  const blob = readJson(file, w);
  requireEvent(blob);
  let event;
  try {
    event = loadEvent(blob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading event');
  }

  const hashResult = event.verifyHash();
  const sigResult = await authorityOf(event, opts);

  if (opts.json) {
    w.json({
      hash: { valid: hashResult.valid },
      signature: { valid: sigResult.valid, signer: sigResult.signer, authority: sigResult.authority },
    });
  } else {
    w.out(`${hashResult.valid ? green('✓') : red('✗')} Hash: ${hashResult.valid ? green('valid') : red('invalid')}`);
    if (sigResult.authority === 'unchecked') {
      w.out(`${red('✗')} Signature: ${yellow('not checked')} ${dim(`(${UNCHECKED_UPDATE})`)}`);
    } else if (sigResult.valid) {
      w.out(`${green('✓')} Signature: ${green('valid')} ${dim(`(signer: ${sigResult.signer})`)}`);
    } else {
      w.out(`${red('✗')} Signature: ${red('invalid')} ${dim(`(tried: ${sigResult.authority.join(', ')})`)}`);
    }
  }

  // The report above already named what failed, so this only carries the exit status —
  // callers gate on `event verify && …` and must not read a zero status as "verified".
  if (!hashResult.valid || !sigResult.valid) {
    throw new CliError('event verification failed', { quiet: true });
  }
}

/**
 * Output the canonical form of the inner spec.
 * @param {string} [file] - JSON event file, or stdin when omitted
 * @param {{json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function eventCanonical(file, opts, w) {
  const blob = readJson(file, w);
  requireEvent(blob);
  let event;
  try {
    event = loadEvent(blob, opts.chain);
  } catch (e) {
    throw new CliError(e.message);
  }
  const canonical = requireCanonical(event.spec, 'show the canonical form of');
  if (opts.json) {
    w.json(canonical);
  } else {
    w.dump(canonical);
  }
}

/**
 * Show message hash, content hash, and stored hash.
 * @param {string} [file] - JSON event file, or stdin when omitted
 * @param {{json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function eventHash(file, opts, w) {
  const blob = readJson(file, w);
  requireEvent(blob);
  let event;
  try {
    event = loadEvent(blob, opts.chain);
  } catch (e) {
    throw new CliError(e.message);
  }
  // Recomputed locally from the spec, so it needs the cleartext at any version —
  // see hasContentHash. `stored` is the different thing: the owner's own hash,
  // carried in a v9 envelope precisely so a reader without the key still has it.
  // A v8 envelope has no such field, so v8 shows the message hash alone.
  const content = event.spec.contentHash();
  if (opts.json) {
    w.json({
      message: event.hash,
      content,
      stored: event.contentHash || null,
    });
  } else {
    w.out(`message: ${event.hash}`);
    w.out(`content: ${content ?? dim('unavailable while sealed')}`);
    if (event.contentHash) {
      w.out(`stored:  ${event.contentHash}`);
    }
  }
}

import { FluxAppSpecBase, ValidationPurpose } from '@runonflux/flux-spec';
import { deserializeSpec, VIEW_MECHANISM } from '@runonflux/flux-spec-backend';
import { CliError } from './errors.js';
import { FAILURE, INTERNAL_NOTE, classify, exitCodeFor } from './validationFailure.js';

/**
 * The version class for a blob, or a CliError naming what was wrong with it.
 * @param {object} blob
 */
export function resolveVersionClass(blob) {
  const version = blob.version;
  if (version == null) {
    throw new CliError('no "version" field in input');
  }
  const VersionClass = FluxAppSpecBase.getVersionClass(version);
  if (!VersionClass) {
    throw new CliError(`unsupported spec version ${version}`);
  }
  return VersionClass;
}

/**
 * Load a spec permissively — the wire form as stored, defaults not filled.
 *
 * deserializeSpec, not resolveVersionClass: an encrypted blob's wire form is matched by
 * the encrypted classes first, so an enterprise app arrives as a SealedSpec the
 * caller can report on. Resolving straight to the version class instead hands an
 * encrypted blob to a cleartext class, which rejects it with a message naming the class
 * the caller should have used — advice for a programmer, printed at an operator.
 */
export function loadSpecTolerant(blob, chain) {
  // Version-check first, purely for the message. deserializeSpec would reject an absent
  // or unknown version too, but as "no spec class registered for version undefined" —
  // its own dispatch table, described to someone who mistyped a field.
  resolveVersionClass(blob);
  // No context: `deserialize` reads under INSPECTION, which is what every caller
  // of this function is doing — showing an operator a document they already
  // hold. `loadSpecStrict` is where the submission question gets asked.
  return deserializeSpec(blob, { chain });
}

/**
 * Load a spec as the network would accept it for submission.
 *
 * Cleartext classes only, and deliberately so: the encrypted classes carry no submission
 * validator because a sealed spec is never validated sealed. The network decrypts at its
 * perimeter and validates the cleartext that comes out. Callers hand this only specs that
 * sealedInstance() answered null for.
 *
 * Asked as a REGISTRATION, because that is the question: would the network take
 * this? `encrypted` defaults to false for the same reason — a spec carrying
 * credentials must fail here exactly as it would there. An operator who intends
 * to submit sealed says so, and the answer changes.
 *
 * @param {Object} blob
 * @param {{encrypted?: boolean, chain: import('@runonflux/flux-spec').Chain}} options -
 *   whether the spec will be submitted sealed, and the chain it is judged on
 */
export function loadSpecStrict(blob, { encrypted = false, chain } = {}) {
  return resolveVersionClass(blob).fromSubmission(blob, {
    purpose: ValidationPurpose.REGISTRATION, encrypted, chain,
  });
}

/**
 * Whether a spec's contents are still ciphertext.
 *
 * Asks `sealed` — "can you be read right now?" — rather than `isEncrypted`, which asks
 * "is this an encrypted app?" and stays true on a decrypted view whose components are
 * right there to read. Every guard and label in this tool is about readability, so they
 * take the readability answer. It is also a plain property, so it survives a consumer
 * resolving two copies of flux-spec-backend, which an instanceof check would not.
 *
 * Takes a raw blob or a loaded spec: the encrypted classes own the wire-form detectors
 * deserializeSpec consults, so callers never sniff `enterprise` themselves.
 */
export function sealedInstance(blobOrSpec, chain) {
  if (blobOrSpec && typeof blobOrSpec.sealed === 'boolean') {
    return blobOrSpec.sealed ? blobOrSpec : null;
  }
  try {
    const spec = deserializeSpec(blobOrSpec, { chain });
    return spec.sealed === true ? spec : null;
  } catch {
    // Unreadable for some other reason — not our question. Let the caller's own parsing
    // report it with a message about the actual defect.
    return null;
  }
}

/**
 * Turn a failure while loading input into the message the operator sees.
 *
 * A CliError is already an answer about their input — "no version field", "unsupported
 * spec version 99" — so it passes through untouched. Wrapping it would bury the precise
 * complaint inside a generic one. Anything else is the deserializer objecting in its own
 * terms, and gets the context of what was being read.
 *
 * The status comes from the error's class, not from where it was caught: a spec that is
 * simply invalid exits INVALID_SPEC wherever it was read, and a library invariant
 * failure exits INTERNAL, so a script never has to tell the two apart by reading stderr.
 *
 * @param {Error} error
 * @param {string} what - e.g. 'loading spec', 'loading old spec', 'loading event'
 */
export function rethrowAsLoadFailure(error, what) {
  if (error instanceof CliError) throw error;
  const { failure } = classify(error);
  throw new CliError(`Error ${what}: ${error.message}`, {
    prefix: false,
    exitCode: exitCodeFor(failure),
    detail: failure === FAILURE.INTERNAL_INVARIANT ? INTERNAL_NOTE : null,
  });
}

/** Reject input that is an event envelope or a spec, when the other was wanted. */
export function requireSpec(blob) {
  if (blob.appSpecifications || blob.zelAppSpecifications || blob.signature) {
    throw new CliError('this looks like an event, not a spec. Use "flux-spec event" instead.');
  }
}

/**
 * Guard for commands that need to read a spec's components. Validation, hashing,
 * conversion and deployment are all defined over the cleartext — the network decrypts at
 * its perimeter and works on what comes out. Without the cleartext there is nothing to
 * do, and reporting on the wrapper alone would claim work the platform never defines.
 *
 * @param {object} spec - a loaded spec
 * @param {string} verb - what the caller was trying to do, e.g. "validate"
 */
export function assertReadable(spec, verb) {
  if (spec.sealed) {
    throw new CliError(`Cannot ${verb} a sealed spec — decrypt it first`, {
      prefix: false,
      detail: sealedSpecRoute(spec),
    });
  }
}

/**
 * The decrypt route's header for each way a container is opened. The
 * mechanism is the container's answer; the spelling of FluxOS's header is this
 * tool's, and it is the only place that spelling lives.
 */
const DECRYPT_HEADER = Object.freeze({
  [VIEW_MECHANISM.HPKE_VIEW]: 'flux-transport-pubkey',
  [VIEW_MECHANISM.ENTERPRISE_KEY]: 'enterprise-key',
});

/**
 * Where the cleartext actually is.
 *
 * The storage key never leaves the node, so nothing can be decrypted locally, not
 * even by the owner. A node re-seals the answer toward a key the caller supplies.
 * Which header depends on how the container was sealed, so the container is asked.
 *
 * Exported so `spec validate`, which refuses from the raw blob, shares one wording
 * with every other refusal.
 *
 * @param {object} spec - a loaded sealed spec
 */
export function sealedSpecRoute(spec) {
  const header = DECRYPT_HEADER[spec.viewMechanism];
  if (!header) {
    throw new Error(`sealedSpecRoute: no decrypt route known for view mechanism ${spec.viewMechanism}`);
  }
  return `  The cleartext lives on a node: GET /apps/appspecifications/<name>/decrypt\n`
    + `  signed as the app owner, with your ${header} header. Run this against what it returns.`;
}

/**
 * The spec's canonical form, or a refusal naming where the cleartext is.
 *
 * Asks the spec rather than its version: `toCanonical()` answers null when nothing
 * signs the container (sealed v9, sealed by the node after the owner signed the
 * cleartext hash) and answers normally for a sealed v8, whose ciphertext is the form
 * its owner signed.
 *
 * @param {object} spec - a loaded spec
 * @param {string} verb - what the caller was trying to do
 */
export function requireCanonical(spec, verb) {
  const canonical = spec.toCanonical();
  if (canonical === null) assertReadable(spec, verb);
  return canonical;
}

/**
 * The spec's content hash, or a refusal. Same contract as requireCanonical.
 */
export function requireContentHash(spec, verb) {
  const contentHash = spec.contentHash();
  if (contentHash === null) assertReadable(spec, verb);
  return contentHash;
}

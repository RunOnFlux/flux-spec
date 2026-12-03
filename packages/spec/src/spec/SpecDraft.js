import { brandClass } from '../identity.js';
import { canonicalJson } from '../canonicalJson.js';
import { deepFreeze } from '../deepFreeze.js';
import { CODES } from '../errorCodes.js';
import { ValidationError } from '../ValidationError.js';
import { buildSpecViewAad } from '../transport/aad.js';
import { SPEC_VIEW_INFO } from '../transport/constants.js';
import { PRIVATE_SUBMISSION } from './privateSubmission.js';

/** @typedef {import('./FluxAppSpecBase.js').SpecBlob} SpecBlob */
/** @typedef {import('./FluxAppSpecBase.js').ErrorEntry} ErrorEntry */
/** @typedef {import('./FluxAppSpecBase.js').UpgradeResult} UpgradeResult */

/**
 * A geolocation entry an upgrade could not carry into the current version:
 * the entry as the legacy spec wrote it, the list it was on, and the place it
 * named as far as it could be read.
 * @typedef {{entry: string, list: 'allow'|'deny', country?: string, region?: string}} UnresolvedRegion
 */

/**
 * A spec upgraded to the current version for its owner to finish and sign: what
 * `upgradeDraft()` answers. Not a spec. It may be incomplete — a field the
 * current version requires that the old one never had, or a value with no form
 * in the new one — and each gap is in `errors` for the owner to fill.
 *
 * Two classes, by what the draft holds:
 * - `SpecDraft` — every value in it was published in the clear, so its
 *   document is open: `document`, `toJSON()`.
 * - `OpenedSpecDraft` — it holds a private app's contents, or values a legacy
 *   spec kept in Flux Storage. Like OpenedSpec it has no wire form: its one
 *   route to bytes is `sealForView()`, which seals the document, its errors and
 *   its warnings to the owner's viewer key.
 */

/**
 * The gap a geolocation entry the upgrade cannot carry leaves in the draft. The
 * entry is absent from the document, so the schema cannot see it: a placement
 * with one entry fewer is valid. A dropped ban is named as a ban, because until
 * the owner restates it the draft is placeable where the app never was.
 *
 * @param {UnresolvedRegion} u
 * @returns {ErrorEntry} a ValidationError entry
 */
function regionError(u) {
  let message;
  if (u.list === 'deny') {
    message = `The ban on region '${u.region}' in ${u.country} could not be resolved to an ISO 3166-2 code.`
      + ' Restate the ban before signing — it is not carried into this draft, which is placeable there until you do.';
  } else if (u.region !== undefined) {
    message = `Region '${u.region}' in ${u.country} could not be resolved to an ISO 3166-2 code.`
      + ' Choose the region again before signing — it is not carried into this draft.';
  } else {
    message = `Geolocation entry '${u.entry}' names no place this draft can carry.`
      + ' Choose the location again before signing — it is not carried into this draft.';
  }
  return {
    path: ['placement', u.list === 'deny' ? 'geoDeny' : 'geoAllow'],
    code: CODES.REGION_UNRESOLVED,
    message,
    value: u.region ?? u.entry,
  };
}

/**
 * Judge an upgraded document by the current version's rules and hold it as a
 * draft.
 *
 * A document that passes the schema is run through the version's door, the
 * private one for a private draft, and the draft holds the canonical form that
 * comes out. One that does not stays as the upgrade wrote it, with the schema's
 * errors. Either way it is complete only with no errors at all.
 *
 * @param {UpgradeResult} upgraded - `document` in the current version's shape,
 *   `unresolvedRegions` as fromLegacy reports them
 * @param {Object} judge
 * @param {typeof import('./FluxAppSpecBase.js').FluxAppSpecBase} judge.VersionClass - the document's version class
 * @param {boolean} judge.encrypted - whether the draft holds private contents
 * @returns {SpecDraft|OpenedSpecDraft}
 */
export function finishDraft({ document, warnings, unresolvedRegions }, { VersionClass, encrypted }) {
  const schema = VersionClass.validateSchema(document);
  /** @type {ErrorEntry[]} */
  const errors = [...schema.errors];
  let held = document;
  if (schema.valid) {
    try {
      held = VersionClass.fromSubmission(document, encrypted ? { [PRIVATE_SUBMISSION]: true } : {}).toCanonical();
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      errors.push(...error.errors);
    }
  }
  errors.push(...unresolvedRegions.map(regionError));
  const Draft = encrypted ? OpenedSpecDraft : SpecDraft;
  return new Draft({ document: held, warnings, errors });
}

export class SpecDraft {
  /** @type {Readonly<import('./FluxAppSpecBase.js').SpecDocument>} */
  #document;
  /** @type {readonly string[]} */
  #warnings;
  /** @type {Readonly<ErrorEntry[]>} */
  #errors;

  /**
   * @param {Object} fields
   * @param {import('./FluxAppSpecBase.js').SpecDocument} fields.document
   * @param {string[]} fields.warnings - what the upgrade changed, for the owner to review
   * @param {ErrorEntry[]} fields.errors - ValidationError entries the owner must resolve
   */
  constructor({ document, warnings, errors }) {
    this.#document = deepFreeze(structuredClone(document));
    this.#warnings = Object.freeze([...warnings]);
    this.#errors = deepFreeze(structuredClone(errors));
    Object.freeze(this);
  }

  /** @returns {number} */
  get version() { return this.#document.version; }
  /** @returns {string} */
  get name() { return this.#document.name; }
  /** @returns {string} */
  get owner() { return this.#document.owner; }

  /** Whether the owner can sign the document as it stands. */
  get complete() { return this.#errors.length === 0; }

  /** @returns {false} */
  // eslint-disable-next-line class-methods-use-this
  get isEncrypted() { return false; }

  get document() { return this.#document; }
  get warnings() { return this.#warnings; }
  get errors() { return this.#errors; }

  toJSON() { return this.#document; }
}

export class OpenedSpecDraft {
  /** @type {Readonly<import('./FluxAppSpecBase.js').SpecDocument>} */
  #document;
  /** @type {readonly string[]} */
  #warnings;
  /** @type {Readonly<ErrorEntry[]>} */
  #errors;

  /** @param {{document: import('./FluxAppSpecBase.js').SpecDocument, warnings: string[], errors: ErrorEntry[]}} fields - as SpecDraft's */
  constructor({ document, warnings, errors }) {
    this.#document = deepFreeze(structuredClone(document));
    this.#warnings = Object.freeze([...warnings]);
    this.#errors = deepFreeze(structuredClone(errors));
    Object.freeze(this);
  }

  /** @returns {number} */
  get version() { return this.#document.version; }
  /** @returns {string} */
  get name() { return this.#document.name; }
  /** @returns {string} */
  get owner() { return this.#document.owner; }
  get complete() { return this.#errors.length === 0; }

  /** @returns {true} */
  // eslint-disable-next-line class-methods-use-this
  get isEncrypted() { return true; }

  /**
   * @returns {never}
   * @throws {TypeError} always: a private draft has no wire form, and no JSON form either
   */
  // eslint-disable-next-line class-methods-use-this
  toJSON() {
    throw new TypeError('OpenedSpecDraft: a private draft has no wire form; seal it with sealForView()');
  }

  /**
   * The draft sealed to its owner's viewer key: `{ spec, warnings, errors }`,
   * since a warning or an error can quote a private value.
   *
   * @param {Object} args
   * @param {import('../transport/TransportCryptoProvider.js').TransportCryptoProvider} args.provider
   * @param {import('../transport/recipient.js').OwnerAuthorizedViewerKey} args.recipient - the viewer key the owner signed
   * @param {number} args.timestamp - Unix milliseconds; bound into the AAD with the draft's name
   * @returns {Promise<import('../transport/TransportEnvelope.js').TransportEnvelope>}
   */
  async sealForView({ provider, recipient, timestamp }) {
    const plaintext = new TextEncoder().encode(canonicalJson({
      spec: this.#document, warnings: this.#warnings, errors: this.#errors,
    }));
    return provider.seal({
      plaintext, aad: buildSpecViewAad({ appName: this.name, timestamp }), recipient, info: SPEC_VIEW_INFO,
    });
  }
}

brandClass(SpecDraft, 'SpecDraft');
brandClass(OpenedSpecDraft, 'OpenedSpecDraft');

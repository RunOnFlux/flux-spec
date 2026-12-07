import { CODES } from '../errorCodes.js';
import { ValidationError } from '../ValidationError.js';
import { findReservedKeys } from '../reservedKeys.js';
import { deepMerge } from '../deepMerge.js';
import { brandClass } from '../identity.js';
import { FluxAppSpecV9 } from './FluxAppSpecV9.js';

/** @import { MarketplaceTemplateDocument } from './types.js' */
/** @import { TemplateVerdict } from './types.js' */
/** @import { SpecBlob } from './types.js' */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TEMPLATE_VERSION = 1_000_000;

/** @type {(value: unknown) => value is Record<string, unknown>} */
const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @type {(value: unknown) => value is Record<string, unknown> & {id?: unknown, overrides?: unknown}} */
const isConfigObject = isPlainObject;

/**
 * One version of a marketplace template, as the marketplace serves it: the v9 spec
 * every deployment of it starts from, the tiers that each override part of that
 * spec, and the locations a deployer may change.
 *
 * Which tier a deployment names, and whether it must name one, is the same rule on
 * every node, and this class is where it is applied: a tiered template needs a
 * `configId` that names one of its tiers, an untiered one needs none.
 */
export class MarketplaceTemplate {
  /** @type {string} */
  #uuid;

  /** @type {number} */
  #templateVersion;

  /** @type {Readonly<SpecBlob>} */
  #spec;

  /** @type {boolean} */
  #useConfig;

  /** @type {ReadonlyMap<string, Readonly<SpecBlob>>} */
  #tiers;

  /** @type {readonly string[]} */
  #userConfigurable;

  /**
   * @param {{uuid: string, templateVersion: number, spec: SpecBlob, useConfig: boolean,
   *   tiers: Map<string, SpecBlob>, userConfigurable: string[]}} parts - checked by `from`
   */
  constructor({ uuid, templateVersion, spec, useConfig, tiers, userConfigurable }) {
    this.#uuid = uuid;
    this.#templateVersion = templateVersion;
    this.#spec = structuredClone(spec);
    this.#useConfig = useConfig;
    this.#tiers = new Map([...tiers].map(([id, overrides]) => [id, structuredClone(overrides)]));
    this.#userConfigurable = Object.freeze([...userConfigurable]);
    Object.freeze(this);
  }

  /**
   * Read a template as the marketplace serves it. Fields the marketplace adds for its
   * own listing are ignored.
   *
   * @param {unknown} document - any value; its shape is what this checks
   * @returns {MarketplaceTemplate}
   * @throws {ValidationError} for a value that is not a template
   */
  static from(document) {
    if (!isPlainObject(document)) {
      throw new ValidationError([{ path: [], code: CODES.WRONG_TYPE, message: 'a template is an object' }]);
    }
    /** @type {import('../types.js').ErrorEntryInput[]} */
    const errors = findReservedKeys(document)
      .map((path) => ({ path, code: CODES.RESERVED_PROPERTY_NAME, message: 'reserved property name' }));
    const { uuid, templateVersion, spec, useConfig, configs, userConfigurable } = document;

    const checkedUuid = typeof uuid === 'string' && UUID.test(uuid) ? uuid : null;
    if (checkedUuid === null) {
      errors.push({ path: ['uuid'], code: CODES.INVALID_VALUE, message: 'uuid must be a lowercase UUID', value: uuid });
    }
    const checkedVersion = typeof templateVersion === 'number' && Number.isSafeInteger(templateVersion)
      && templateVersion >= 1 && templateVersion <= MAX_TEMPLATE_VERSION ? templateVersion : null;
    if (checkedVersion === null) {
      errors.push({
        path: ['templateVersion'],
        code: CODES.OUT_OF_RANGE,
        message: `templateVersion must be an integer from 1 to ${MAX_TEMPLATE_VERSION}`,
        meta: { minimum: 1, maximum: MAX_TEMPLATE_VERSION },
        value: templateVersion,
      });
    }
    const checkedSpec = isPlainObject(spec) ? spec : null;
    if (checkedSpec === null) {
      errors.push({ path: ['spec'], code: CODES.WRONG_TYPE, message: 'spec must be an object', meta: { expected: 'object' } });
    }
    if (useConfig !== undefined && typeof useConfig !== 'boolean') {
      errors.push({ path: ['useConfig'], code: CODES.WRONG_TYPE, message: 'useConfig must be a boolean', value: useConfig });
    }

    /** @type {Map<string, SpecBlob>} */
    const tiers = new Map();
    if (configs !== undefined && !Array.isArray(configs)) {
      errors.push({ path: ['configs'], code: CODES.WRONG_TYPE, message: 'configs must be an array', meta: { expected: 'array' } });
    } else {
      for (const [index, config] of (configs ?? []).entries()) {
        const id = isConfigObject(config) ? config.id : undefined;
        const overrides = isConfigObject(config) ? config.overrides ?? {} : undefined;
        if (typeof id !== 'string' || !UUID.test(id)) {
          errors.push({ path: ['configs', index, 'id'], code: CODES.INVALID_VALUE, message: 'a config id must be a lowercase UUID', value: id });
        } else if (tiers.has(id)) {
          errors.push({ path: ['configs', index, 'id'], code: CODES.DUPLICATE_VALUE, message: `config ${id} is listed twice`, value: id });
        } else if (!isPlainObject(overrides)) {
          errors.push({ path: ['configs', index, 'overrides'], code: CODES.WRONG_TYPE, message: 'overrides must be an object', meta: { expected: 'object' } });
        } else {
          tiers.set(id, overrides);
        }
      }
    }

    /** @type {?string[]} */
    let checkedUserConfigurable = null;
    if (userConfigurable === undefined) {
      checkedUserConfigurable = [];
    } else if (Array.isArray(userConfigurable) && userConfigurable.every((entry) => typeof entry === 'string')) {
      checkedUserConfigurable = userConfigurable;
    } else {
      errors.push({ path: ['userConfigurable'], code: CODES.WRONG_TYPE, message: 'userConfigurable must be an array of strings', meta: { expected: 'array' } });
    }

    if (errors.length > 0 || checkedUuid === null || checkedVersion === null || checkedSpec === null || checkedUserConfigurable === null) {
      throw new ValidationError(errors);
    }
    return new MarketplaceTemplate({
      uuid: checkedUuid,
      templateVersion: checkedVersion,
      spec: checkedSpec,
      useConfig: useConfig === true,
      tiers,
      userConfigurable: checkedUserConfigurable,
    });
  }

  /** @returns {string} */
  get uuid() { return this.#uuid; }

  /** @returns {number} */
  get templateVersion() { return this.#templateVersion; }

  /** @returns {boolean} whether a deployment names one of the tiers */
  get useConfig() { return this.#useConfig; }

  /** @returns {string[]} the tiers' ids, in the order the template lists them */
  get configIds() { return [...this.#tiers.keys()]; }

  /** @returns {readonly string[]} the locations a deployer may change; see `FluxAppSpecV9.matchesTemplate` */
  get userConfigurable() { return this.#userConfigurable; }

  /**
   * What is wrong with a deployment naming `configId`, or null when the template
   * accepts it.
   *
   * @param {?string} configId
   * @returns {?string}
   */
  configIdProblem(configId) {
    // consensus: marketplace-untiered-no-config
    if (!this.#useConfig) return configId ? 'the template is not tiered, so configId must be null' : null;
    if (!configId) return 'the template is tiered, so a configId is required';
    // consensus: marketplace-tier-known
    return this.#tiers.has(configId) ? null : `the template has no config ${configId}`;
  }

  /**
   * The spec the template gives a deployment of one tier, completed with the
   * deployer's own name, owner and contacts.
   *
   * @param {?string} configId - the tier; null for an untiered template
   * @param {{name: string, owner: string, contacts: import('../v9Types.js').V9Contacts,
   *   chain: import('../Chain.js').Chain}} deployer - `chain` is the network it deploys on
   * @returns {FluxAppSpecV9}
   * @throws {ValidationError} for a configId the template does not accept, and as
   *   `FluxAppSpecV9.fromSubmission` does for a template spec that is not valid
   */
  specFor(configId, {
    name, owner, contacts, chain,
  }) {
    const problem = this.configIdProblem(configId);
    if (problem !== null) {
      throw new ValidationError([{
        path: ['marketplace', 'configId'], code: CODES.INVALID_VALUE, message: problem, value: configId,
      }]);
    }
    const base = configId ? deepMerge(this.#spec, this.#tiers.get(configId)) : structuredClone(this.#spec);
    if (!isPlainObject(base)) throw new Error('MarketplaceTemplate: a tier merged into the template is a document');
    return FluxAppSpecV9.fromSubmission({
      ...base, name, owner, contacts,
    }, { chain });
  }

  /**
   * Whether a deployed spec is a deployment of this template: it names this template
   * and version and a tier the template accepts, and every location outside
   * `userConfigurable` equals the tier's spec.
   *
   * @param {FluxAppSpecV9} spec
   * @returns {TemplateVerdict}
   * @throws {ValidationError} as `FluxAppSpecV9.fromSubmission` does for a template
   *   spec that is not valid
   */
  check(spec) {
    const { marketplace } = spec;
    if (!marketplace) return { matches: false, mismatches: ['the spec names no marketplace template'], unresolved: [] };
    if (marketplace.templateId !== this.#uuid || marketplace.templateVersion !== this.#templateVersion) {
      return {
        matches: false,
        mismatches: [`the spec names template ${marketplace.templateId} v${marketplace.templateVersion}, not ${this.#uuid} v${this.#templateVersion}`],
        unresolved: [],
      };
    }
    const problem = this.configIdProblem(marketplace.configId);
    if (problem !== null) return { matches: false, mismatches: [problem], unresolved: [] };
    const canonical = spec.toCanonical();
    const templateSpec = this.specFor(marketplace.configId, {
      name: canonical.name, owner: canonical.owner, contacts: canonical.contacts, chain: spec.chain,
    });
    return spec.matchesTemplate(templateSpec, [...this.#userConfigurable]);
  }
}

brandClass(MarketplaceTemplate, 'MarketplaceTemplate');

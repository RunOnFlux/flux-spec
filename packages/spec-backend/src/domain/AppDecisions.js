import { AppDecision, DECISION_CHECKS } from './AppDecision.js';
import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import { asError } from '@runonflux/flux-spec/internal';

/** @import { AppDecisionFields } from './types.js' */
/** @import { StorageIndex, StorageQuery } from '../provider/types.js' */

/**
 * Chain order of two decisions: height, then the transaction's place in the block.
 * @param {AppDecision} a
 * @param {AppDecision} b
 * @returns {number}
 */
function inChainOrder(a, b) {
  return a.height - b.height || a.txIndex - b.txIndex;
}

/**
 * The decision of each group that comes last in chain order.
 * @param {AppDecision[]} decisions - at least one
 * @returns {AppDecision}
 */
function latestOf(decisions) {
  return decisions.reduce((held, decision) => (inChainOrder(held, decision) < 0 ? decision : held));
}

/**
 * The node's decisions: one AppDecision per decided app message, stored through
 * a StorageProvider and keyed by the message's hash.
 *
 * A cache of decideName over the stored messages and the node's chain facts,
 * so it can always be derived again: a message with a payment record and no
 * decision under the current rule version is undecided.
 */
export class AppDecisions {
  /** @type {string} */
  static STORE = 'appDecisions';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['hash'], unique: true },
    { fields: ['name'] },
    { fields: ['height'] },
    { fields: ['identity'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<AppDecisionFields>} */
  #records;

  /** @type {(stored: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{ onUnreadable?: ((stored: object, error: Error) => void)|undefined }} [options]
   *   told of each stored decision that cannot be read; the decision is left out
   */
  constructor(provider, { onUnreadable = () => {} } = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('AppDecisions requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, AppDecisions.STORE, DECISION_CHECKS, onUnreadable);
    this.#onUnreadable = onUnreadable;
  }

  /**
   * @param {object} stored
   * @returns {?AppDecision}
   */
  #read(stored) {
    try {
      return AppDecision.deserialize(stored);
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  /**
   * @param {Record<string, unknown>} query
   * @param {Omit<import('../provider/types.js').FindOptions, 'fields'>} [options]
   * @returns {Promise<AppDecision[]>}
   */
  async #find(query, options) {
    const stored = await this.#records.find(query, options);
    return stored.map((s) => this.#read(s)).filter((decision) => decision !== null);
  }

  /** Creates the indexes the collection's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(AppDecisions.STORE, AppDecisions.INDEXES);
  }

  /**
   * The decisions of some messages.
   * @param {string[]} hashes
   * @returns {Promise<Map<string, AppDecision>>} by hash
   */
  async byHashes(hashes) {
    if (hashes.length === 0) return new Map();
    const decisions = await this.#find({ hash: { in: hashes } });
    return new Map(decisions.map((decision) => [decision.hash, decision]));
  }

  /**
   * Every message hash decided under a rule version.
   * @param {number} ruleVersion
   * @returns {Promise<Set<string>>}
   */
  async decidedHashes(ruleVersion) {
    const stored = await this.#records.find({ ruleVersion }, { fields: ['hash'] });
    return new Set(stored.map((s) => s.hash));
  }

  /**
   * Each name's latest applied decision in chain order: the message its
   * registry record stands on.
   * @param {string[]} [names] - lower-cased; every name when omitted
   * @returns {Promise<Map<string, AppDecision>>} by name
   */
  async latestApplied(names) {
    /** @type {StorageQuery & {name?: StorageQuery}} */
    const query = { decision: 'applied' };
    if (names) query.name = { in: names };
    /** @type {Map<string, AppDecision>} */
    const latest = new Map();
    for (const decision of await this.#find(query)) {
      const held = latest.get(decision.name);
      if (!held || inChainOrder(held, decision) < 0) latest.set(decision.name, decision);
    }
    return latest;
  }

  /**
   * Every applied decision of a name.
   * @param {string} name - lower-cased
   * @returns {Promise<AppDecision[]>}
   */
  async appliedFor(name) {
    return this.#find({ name, decision: 'applied' });
  }

  /**
   * The app with an identity: the name it was applied under and the uuid of its
   * latest applied message. A v1-v8 app's identity is its name, which every
   * registration of the name shares, so the latest registration's app answers.
   * Only an applied decision carries an identity.
   * @param {string} identity
   * @returns {Promise<?{name: string, uuid: string}>} the lower-cased name; null
   *   with no applied message
   */
  async appOf(identity) {
    const decisions = await this.#find({ identity });
    if (decisions.length === 0) return null;
    const { name, uuid } = latestOf(decisions);
    if (uuid === null) throw new Error('AppDecisions: a decision with an identity is applied, and names its app');
    return { name, uuid };
  }

  /**
   * The applied messages of a name that belong to another app than `uuid`.
   * @param {string} name - lower-cased
   * @param {string} uuid
   * @returns {Promise<string[]>} hashes
   */
  async otherAppsHashes(name, uuid) {
    const stored = await this.#records.find(
      { name, decision: 'applied', uuid: { ne: uuid } },
      { fields: ['hash'] },
    );
    return stored.map((s) => s.hash);
  }

  /**
   * The applied messages of earlier apps of each name: every applied message
   * whose app is not the app of the name's latest applied message. A name
   * registered again after expiry is another app.
   * @param {string[]} [names] - lower-cased; every name when omitted
   * @returns {Promise<string[]>} hashes
   */
  async earlierAppsHashes(names) {
    /** @type {StorageQuery & {name?: StorageQuery}} */
    const query = { decision: 'applied' };
    if (names) query.name = { in: names };
    /** @type {Map<string, AppDecision[]>} */
    const byName = new Map();
    for (const decision of await this.#find(query)) {
      let applied = byName.get(decision.name);
      if (!applied) {
        applied = [];
        byName.set(decision.name, applied);
      }
      applied.push(decision);
    }
    /** @type {string[]} */
    const hashes = [];
    for (const applied of byName.values()) {
      const { uuid } = latestOf(applied);
      for (const decision of applied) if (decision.uuid !== uuid) hashes.push(decision.hash);
    }
    return hashes;
  }

  /**
   * Stores decisions, each replacing any earlier decision of its message.
   * @param {AppDecision[]} decisions
   */
  async write(decisions) {
    if (decisions.length === 0) return;
    for (const decision of decisions) {
      if (!(decision instanceof AppDecision)) throw new Error('AppDecisions.write: write AppDecision instances');
    }
    await this.#provider.remove(AppDecisions.STORE, { hash: { in: decisions.map((d) => d.hash) } });
    await this.#provider.insert(AppDecisions.STORE, decisions.map((d) => d.serialize()));
  }

  /**
   * Removes decisions, leaving their messages undecided.
   * @param {string[]} hashes
   */
  async undecide(hashes) {
    if (hashes.length === 0) return;
    await this.#provider.remove(AppDecisions.STORE, { hash: { in: hashes } });
  }

  /**
   * Removes every decision of the names, leaving all their messages undecided.
   * @param {string[]} names - lower-cased
   */
  async undecideNames(names) {
    if (names.length === 0) return;
    await this.#provider.remove(AppDecisions.STORE, { name: { in: names } });
  }

  /**
   * Removes every decision of a message mined above a height: those messages
   * are undecided until the scan records their payments again.
   * @param {number} height
   */
  async undecideAbove(height) {
    await this.#provider.remove(AppDecisions.STORE, { height: { gt: height } });
  }
}

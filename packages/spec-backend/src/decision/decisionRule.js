import {
  UpdatePolicy, ValidationError, appUuid, registrationIdentity, isAppIdentity, v7SecretsRefusal, v7RepoauthRefusal, pgpPayloadFingerprint,
  SealedSpecBase, termEndTime,
  APP_EVENT_TYPE,
} from '@runonflux/flux-spec';
import { AppDecision } from '../domain/AppDecision.js';
import { authorizeAppEvent } from '../event/authorizeAppEvent.js';
import { verifierFromRecovered } from '../signature/verify.js';
import { present } from '@runonflux/flux-spec/internal';

/**
 * The rule that decides app messages: for one name, each paid message in chain
 * order gets one decision, applied or refused with a reason, from the chain
 * facts of the node's own scan, the message's contents, the addresses its
 * signature recovers to, and the decisions before it.
 *
 * Every question about the node's chain state (activation, fees, entitlement,
 * signer lists, secrets history, block times) is asked of `chain`, so this
 * function reads nothing but its arguments and every node holding the same
 * messages reaches the same decisions.
 *
 * A rule this node cannot evaluate (a price history not in force, a fault in
 * the code) is not a refusal: the walk stops before that message, which stays
 * undecided with every later one for the name, and the caller takes the name
 * again on its next run. A refusal written for it would be permanent and drop,
 * on this node alone, an app every other node keeps.
 */

/** Decisions carry the rule version they were made under. */
export const RULE_VERSION = 4;
// consensus: name-payment-window
/** A v9 message is paid for this long after its signing, by its block's stamp. */
export const PAYMENT_WINDOW_MS = 60 * 60 * 1000;
// consensus: name-hold-seconds
/** After an app's term ends, only its last owner may register the name for this long. */
export const NAME_HOLD_SECONDS = 30 * 24 * 60 * 60;
// consensus: signed-ahead-allowance
/**
 * How far a v9 message's signed time may sit after its paying block's time —
 * fluxd's own allowance for a block stamped ahead of the clock. A message is
 * priced at its signed time, so one dated further ahead would price at rates
 * already announced but not yet in force.
 */
export const SIGNED_AHEAD_MS = 5 * 60 * 1000;

export const APPLIED = 'applied';
export const REFUSED = 'refused';

export const REGISTRATION = 'registration';
export const UPDATE = 'update';

/** @import { DecisionChain } from './types.js' */
/** @import { PriceMoment } from './types.js' */
/** @import { DecisionEntry } from './types.js' */
/** @import { DecideNameResult } from './types.js' */
/** @import { ReplacedMessage } from './types.js' */
/** @import { RecentUpdate } from './types.js' */
/** @import { StoredSpec } from '../types.js' */
/** @import { SealedFieldUse } from '@runonflux/flux-spec' */
/** @import { SealedFieldSubmission } from '@runonflux/flux-spec' */

/**
 * A message whose spec parsed, and so whose event did too.
 * @typedef {DecisionEntry & {spec: StoredSpec, event: import('./types.js').DecisionEvent}} ParsedEntry
 */

/**
 * Whether a message's spec, and with it its event, parsed.
 * @param {DecisionEntry} entry
 * @returns {entry is ParsedEntry}
 */
const isParsed = (entry) => entry.spec !== null && entry.event !== null;

/**
 * A decided entry that was applied: an applied decision is made only on a parsed spec.
 * @typedef {DecisionEntry & {spec: StoredSpec, decision: AppDecision}} AppliedEntry
 */

/**
 * The fields of a decision this rule states beyond the message's own.
 * @typedef {{decision: 'applied'|'refused', reason?: ?string, fee?: ?string, uuid?: ?string,
 *   identity?: ?string, termStart?: ?number}} DecisionFields
 */

/**
 * @param {DecisionEntry} entry
 * @param {string} name
 * @param {DecisionFields} fields
 * @returns {AppDecision}
 */
function decisionFor(entry, name, fields) {
  return new AppDecision({
    hash: entry.hash,
    name,
    height: entry.record.height,
    txIndex: entry.record.txIndex,
    txid: entry.record.txid,
    valueSat: entry.record.valueSat,
    blockTime: entry.record.blockTime ?? null,
    type: entry.type,
    reason: null,
    fee: null,
    uuid: null,
    identity: null,
    termStart: null,
    ruleVersion: RULE_VERSION,
    ...fields,
  });
}

/**
 * The moment a message is priced at: its signed time in seconds and the height
 * of the block that confirms its payment. A quote, with no confirming block
 * yet, passes the next block's height.
 * @param {{timestamp: number, height: number}} message - `timestamp` in ms
 * @returns {PriceMoment}
 */
export function priceMoment({ timestamp, height }) {
  return { time: Math.floor(timestamp / 1000), height };
}

/**
 * What a v9 update reads of the message it replaces — the latest applied one:
 * when the term it holds started (`prevRegisteredAt`: its term start, or for a
 * v1-v8 term recorded without one, its block's time), the moment that term was
 * bought at (`prevAt`), and the time in ms the update must be signed after
 * (`signAfter`). The update's term starts at its signed time, so it is signed
 * after the message it replaces was mined and, for a v9 one, signed; a v1-v8
 * message's signed time is bounded by no rule, so only its block counts.
 * @param {{timestamp: number, height: number, version: number, termStart: ?number,
 *   blockTime: number}} replaced - its signed timestamp (ms), height, spec
 *   version, decided term start and block time (seconds)
 * @returns {ReplacedMessage}
 */
export function replacedMessage({
  timestamp, height, version, termStart, blockTime,
}) {
  return {
    prevAt: priceMoment({ timestamp, height }),
    prevRegisteredAt: termStart ?? blockTime,
    // consensus: stamped-after-predecessor
    signAfter: Math.max(blockTime * 1000, version >= 9 ? timestamp : 0),
  };
}

/** @param {DecisionEntry} entry */
function momentOf(entry) {
  return priceMoment({ timestamp: entry.timestamp, height: entry.record.height });
}

/**
 * @param {DecisionEntry} entry
 * @param {string} name
 * @param {string} reason
 * @param {?bigint} [fee]
 */
function refused(entry, name, reason, fee = null) {
  return decisionFor(entry, name, { decision: REFUSED, reason, fee: fee === null ? null : String(fee) });
}

/**
 * A sealed v7 component field: the spec's reader of it, the decider's chain
 * query for its earlier uses, the rule that judges it, and the refusal it gives.
 * Each rule reads the one field it judges.
 * @typedef {{field: 'secrets'|'repoauth', read: 'getComponentSecrets'|'getComponentRepoauth',
 *   earlier: 'historicalV7SecretsBefore'|'historicalV7RepoauthBefore', reason: string,
 *   rule(submission: SealedFieldSubmission, uses: {live: SealedFieldUse[], earlier: SealedFieldUse[]}): ?object}} SealedField
 */

/**
 * A component's sealed fields, as a v7 spec's readers answer them.
 * @typedef {{componentName: string, secrets?: string, repoauth?: string}} SealedComponent
 */

/** @type {readonly SealedField[]} */
const SEALED_FIELDS = Object.freeze([
  {
    field: 'secrets', read: 'getComponentSecrets', earlier: 'historicalV7SecretsBefore', rule: v7SecretsRefusal, reason: 'secrets-conflict',
  },
  {
    field: 'repoauth', read: 'getComponentRepoauth', earlier: 'historicalV7RepoauthBefore', rule: v7RepoauthRefusal, reason: 'repoauth-conflict',
  },
]);

/**
 * A spec's components carrying a sealed field; none for a spec with no reader of it.
 * @param {StoredSpec} spec
 * @param {SealedField['read']} read
 * @returns {SealedComponent[]}
 */
function sealedComponents(spec, read) {
  if (spec instanceof SealedSpecBase) return [];
  return read === 'getComponentSecrets' ? spec.getComponentSecrets() : spec.getComponentRepoauth();
}

/** @typedef {SealedComponent & {fingerprint: string}} FingerprintedComponent */

/**
 * Each spec's components carrying a sealed field, with the field's fingerprint,
 * by field. A spec does not change, so each is fingerprinted once.
 * @type {Record<SealedField['field'], WeakMap<StoredSpec, FingerprintedComponent[]>>}
 */
const FINGERPRINTED = { secrets: new WeakMap(), repoauth: new WeakMap() };

/**
 * A spec's components carrying a sealed field, each with its fingerprint.
 * @param {StoredSpec} spec
 * @param {SealedField} sealed
 * @returns {FingerprintedComponent[]}
 */
function fingerprintedComponents(spec, { field, read }) {
  const known = FINGERPRINTED[field].get(spec);
  if (known) return known;
  const components = sealedComponents(spec, read);
  if (components.length === 0) return [];
  const fingerprinted = components.map((component) => ({ ...component, fingerprint: pgpPayloadFingerprint(component[field]) }));
  FINGERPRINTED[field].set(spec, fingerprinted);
  return fingerprinted;
}

/**
 * What the app that holds this name carries in a sealed field in its applied
 * messages before index `i`: what an update of its own may keep, whoever it
 * names as owner.
 * @param {DecisionEntry[]} entries
 * @param {number} i
 * @param {string} name
 * @param {SealedField} sealed
 * @returns {SealedFieldUse[]}
 */
function ownSealedUses(entries, i, name, sealed) {
  const { field } = sealed;
  /** @type {SealedFieldUse[]} */
  const uses = [];
  for (const earlier of entries.slice(0, i)) {
    if (earlier.decision?.decision !== APPLIED || !earlier.spec) continue;
    for (const component of fingerprintedComponents(earlier.spec, sealed)) {
      uses.push({
        appName: name, owner: earlier.spec.owner, [field]: component[field], fingerprint: component.fingerprint,
      });
    }
  }
  return uses;
}

/**
 * The refusal reason for a message's sealed component fields, or null: a value
 * another owner used in a message mined before this one, unless the app's own
 * applied messages carry it (and, for repository credentials, unless the
 * owner's own apps do). Read in chain order, so every node decides the same
 * whenever it decides.
 * @param {StoredSpec} spec
 * @param {{name: string, record: import('./types.js').DecisionPaymentRecord, isRegistration: boolean,
 *   entries: DecisionEntry[], i: number}} at
 * @param {DecisionChain} chain
 * @returns {Promise<?string>}
 */
async function sealedFieldsRefusal(spec, { name, record, isRegistration, entries, i }, chain) {
  for (const sealed of SEALED_FIELDS) {
    const components = fingerprintedComponents(spec, sealed);
    if (components.length === 0) continue;
    // eslint-disable-next-line no-await-in-loop
    const earlier = await chain[sealed.earlier](record);
    const ownUses = ownSealedUses(entries, i, name, sealed);
    for (const component of components) {
      const refusal = sealed.rule(
        {
          [sealed.field]: component[sealed.field],
          fingerprint: component.fingerprint,
          appName: name,
          owner: spec.owner,
          componentName: component.componentName,
          isRegistration,
        },
        { live: ownUses, earlier },
      );
      if (refusal) return sealed.reason;
    }
  }
  return null;
}

/**
 * Whether a spec version is accepted at a height: only a height the chain names
 * activates it.
 * @param {DecisionChain} chain
 * @param {number} version
 * @param {number} height
 */
function activeAt(chain, version, height) {
  const from = chain.activationHeight(version);
  // consensus: decision-version-activated
  return typeof from === 'number' && Number.isSafeInteger(from) && height >= from;
}

/**
 * Whether a decided entry was applied: an applied decision is made only on a parsed spec.
 * @param {DecisionEntry} entry
 * @returns {entry is AppliedEntry}
 */
function isApplied(entry) {
  return entry.decision?.decision === APPLIED && entry.spec != null;
}

/**
 * The latest applied entry before index `i`, or null.
 * @param {DecisionEntry[]} entries
 * @param {number} i
 * @returns {?AppliedEntry}
 */
function latestApplied(entries, i) {
  for (const earlier of entries.slice(0, i).reverse()) {
    if (isApplied(earlier)) return earlier;
  }
  return null;
}

/**
 * The state a predecessor stands in, as the spec's term accessors read it.
 * @param {AppliedEntry} entry
 */
function standingState(entry) {
  return { height: entry.record.height, registeredAt: entry.decision.termStart };
}

/**
 * The confirming block's time of `entry`, where the term it is measured
 * against needs one: a term with a start (a v9 term) is measured in block
 * time; one without (a v1-v8 term) in heights, and asks for none.
 * @param {DecisionEntry} entry
 * @param {AppliedEntry} standing
 * @param {DecisionChain} chain
 * @returns {Promise<?number>}
 */
async function blockTimeAgainst(entry, standing, chain) {
  if (Number.isFinite(entry.record.blockTime)) return entry.record.blockTime;
  if (standing.decision.termStart === null) return null;
  return chain.blockTime(entry);
}

/**
 * Where an update that bought a term starts it.
 * @param {ParsedEntry} entry
 * @param {PriceMoment} at
 * @param {AppliedEntry} predecessor
 * @param {DecisionChain} chain
 */
async function newTermStart(entry, at, predecessor, chain) {
  // consensus: v9-update-term-starts-at-stamp
  if (entry.spec.version >= 9) return at.time;
  return blockTimeAgainst(entry, predecessor, chain);
}

/**
 * The applied updates to the app `uuid` before index `i`, stamped with their
 * confirming blocks' times: what the free-update limit counts. An earlier app
 * registered under the same name is another app, and its updates do not count.
 * @param {DecisionEntry[]} entries
 * @param {number} i
 * @param {DecisionChain} chain
 * @param {?string} uuid
 * @returns {Promise<RecentUpdate[]>}
 */
async function appliedUpdatesBefore(entries, i, chain, uuid) {
  /** @type {RecentUpdate[]} */
  const events = [];
  for (const earlier of entries.slice(0, i)) {
    if (earlier.decision?.decision === APPLIED && earlier.type === UPDATE && earlier.decision.uuid === uuid) {
      // eslint-disable-next-line no-await-in-loop
      const blockTime = earlier.record.blockTime ?? await chain.blockTime(earlier);
      events.push({ type: APP_EVENT_TYPE.UPDATE, timestamp: blockTime * 1000 });
    }
  }
  return events;
}

/**
 * One message's decision, or throws when this node cannot evaluate a rule.
 * @param {DecisionEntry[]} entries - the name's messages in chain order, every
 *   one before `i` decided
 * @param {number} i
 * @param {string} name
 * @param {DecisionChain} chain
 * @returns {Promise<AppDecision>}
 */
async function decideOne(entries, i, name, chain) {
  const entry = present(entries[i], 'the entry being decided');
  const { record } = entry;

  // A voided payment, first of all: an UnclaimedPaymentMessage inside the
  // payment's void window named its hash, so its contents, whenever they
  // arrived, are not read.
  if (record.voided) return refused(entry, name, 'unclaimed');

  // Every message, first: the owner's signed timestamp cannot change without
  // the owner's key, so a message carrying the timestamp of an earlier one for
  // the name is that message paid for again.
  if (entries.slice(0, i).some((earlier) => earlier.timestamp === entry.timestamp)) {
    return refused(entry, name, 'replayed');
  }

  if (!isParsed(entry)) return refused(entry, name, 'invalid');
  const parsed = entry;
  const { spec } = parsed;
  // A name in an identity's form is reserved for identities, whatever version
  // the message is: the legacy classes tolerate it on read so history replays.
  if (isAppIdentity(spec.name)) return refused(entry, name, 'invalid');
  if (!activeAt(chain, spec.version, record.height)) return refused(entry, name, 'not-activated');

  // Content in the clear is invalid wherever it is read: a content app is
  // encrypted, and a cleartext spec carrying content came through a node that
  // skipped the submission rule.
  if (spec.clearContentErrors().length > 0) return refused(entry, name, 'invalid');

  if (spec.version >= 9) {
    // The chain's clock is the block's stamp: a payment mined more than the
    // window after the signing is not this message's payment.
    const paidAt = entry.record.blockTime ?? await chain.blockTime(entry);
    if (paidAt * 1000 - entry.timestamp > PAYMENT_WINDOW_MS) return refused(entry, name, 'paid-late');
    if (entry.timestamp > paidAt * 1000 + SIGNED_AHEAD_MS) return refused(entry, name, 'dated-ahead');
  }

  // Sealed values another owner used before, in a message mined before this
  // one, are refused; the app's own it keeps, whoever it names as owner.
  const sealedConflict = await sealedFieldsRefusal(spec, {
    name, record, isRegistration: entry.type === REGISTRATION, entries, i,
  }, chain);
  if (sealedConflict) return refused(entry, name, sealedConflict);

  if (entry.type === REGISTRATION) {
    const standing = latestApplied(entries, i);
    if (standing) {
      // A v1-v8 term asks for no block time: its accessors read heights alone.
      const clock = { currentHeight: record.height, tipBlockTime: await blockTimeAgainst(entry, standing, chain) };
      if (!standing.spec.isExpired(standingState(standing), clock)) return refused(entry, name, 'name-held');
      // For 30 days after the term ended only the app's last owner may take the
      // name again, judged at this block's time against the term's end, from
      // the v9 height on so that it never judges history. A cancelled term
      // ended at the cancellation's block.
      if (activeAt(chain, 9, record.height) && !entry.signers.includes(standing.spec.owner)) {
        const now = clock.tipBlockTime ?? await chain.blockTime(entry);
        const ended = standing.spec.isCancellation
          ? standing.record.blockTime ?? await chain.blockTime(standing)
          : await termEndTime(standing.spec.expiresAt(standingState(standing)), {
            currentHeight: clock.currentHeight, tipBlockTime: now, blockTimeAt: (/** @type {number} */ height) => chain.blockTimeAtHeight(height),
          }, standing.spec.chain);
        if (now - ended < NAME_HOLD_SECONDS) return refused(entry, name, 'name-reserved');
      }
    }

    const fee = await chain.registrationFee(spec, momentOf(entry));
    if (fee === 0n) return refused(entry, name, 'pricing-unavailable');
    if (BigInt(record.valueSat) < fee) return refused(entry, name, 'underpaid', fee);

    if (await chain.entitlementRefusal(spec, record.height)) return refused(entry, name, 'not-entitled', fee);

    const uuid = appUuid(spec.name, entry.hash);
    return decisionFor(entry, name, {
      decision: APPLIED,
      fee: String(fee),
      uuid,
      identity: registrationIdentity(uuid),
      termStart: record.blockTime ?? null,
    });
  }

  const predecessor = latestApplied(entries, i);
  if (!predecessor) return refused(entry, name, 'nothing-to-update');

  // The event's renewal assessment reads the predecessor's spec and content hash.
  const previousState = {
    owner: predecessor.spec.owner,
    spec: predecessor.spec,
    contentHash: predecessor.contentHash,
  };
  const authorized = await authorizeAppEvent(parsed.event, {
    verifyFn: verifierFromRecovered(entry.signers),
    previousState,
    height: record.height,
  });
  if (!authorized.valid) return refused(entry, name, 'unauthorized');

  try {
    UpdatePolicy.assertCompatible(predecessor.spec, spec);
  } catch {
    return refused(entry, name, 'incompatible');
  }

  // An update its regime cannot price costs 0 and would apply as a free one.
  if (!(await chain.pricedAt(spec, momentOf(entry)))) return refused(entry, name, 'pricing-unavailable');

  const at = momentOf(entry);
  let prevRegisteredAt = predecessor.decision.termStart;
  if (spec.version >= 9) {
    const replaced = replacedMessage({
      timestamp: predecessor.timestamp,
      height: predecessor.record.height,
      version: predecessor.spec.version,
      termStart: predecessor.decision.termStart,
      blockTime: predecessor.record.blockTime ?? await chain.blockTime(predecessor),
    });
    if (entry.timestamp <= replaced.signAfter) return refused(entry, name, 'stamped-early');
    ({ prevRegisteredAt } = replaced);
  }
  // A v9 event's signed renewal intent; a v1-v8 event carries none.
  const extend = 'extend' in parsed.event && parsed.event.extend === true;
  const fee = await chain.updateFee(spec, predecessor.spec, {
    at,
    prevAt: momentOf(predecessor),
    prevRegisteredAt,
    extend,
    recentEvents: () => appliedUpdatesBefore(entries, i, chain, predecessor.decision.uuid),
  });
  if (fee === null) return refused(entry, name, 'free-allowance-spent');
  if (BigInt(record.valueSat) < fee) return refused(entry, name, 'underpaid', fee);

  if (await chain.entitlementRefusal(spec, record.height)) return refused(entry, name, 'not-entitled', fee);

  return decisionFor(entry, name, {
    decision: APPLIED,
    fee: String(fee),
    uuid: predecessor.decision.uuid,
    identity: predecessor.decision.identity,
    // A free update bought no time, so it keeps the term it supersedes; a
    // renewal starts a new term whatever it cost. A v9 term starts at the
    // signed time it was priced at; a v1-v8 term at its block.
    termStart: fee === 0n && !extend
      ? predecessor.decision.termStart
      : await newTermStart(parsed, at, predecessor, chain),
  });
}

/**
 * Decides a name's messages from `from` onwards.
 *
 * A spec the pricer rejects as invalid is `refused: invalid`; any other failure
 * of a rule stops the walk there.
 *
 * @param {object} params
 * @param {string} params.name - the name, lower-cased
 * @param {DecisionEntry[]} params.entries - every stored message for the name
 *   with a payment record, in chain order; those before `from` carry their
 *   decisions
 * @param {number} params.from - index of the first message to decide
 * @param {DecisionChain} params.chain
 * @returns {Promise<DecideNameResult>}
 */
export async function decideName({
  name, entries, from, chain,
}) {
  /** @type {AppDecision[]} */
  const decisions = [];
  const walked = entries.map((entry, index) => (index < from ? entry : { ...entry, decision: null }));
  for (let i = from; i < walked.length; i += 1) {
    const entry = present(walked[i], 'an entry the walk reaches');
    let decision;
    try {
      // eslint-disable-next-line no-await-in-loop
      decision = await decideOne(walked, i, name, chain);
    } catch (error) {
      if (!(error instanceof ValidationError)) return { decisions, blocked: { hash: entry.hash, error } };
      decision = refused(entry, name, 'invalid');
    }
    walked[i] = { ...entry, decision };
    decisions.push(decision);
  }
  return { decisions, blocked: null };
}

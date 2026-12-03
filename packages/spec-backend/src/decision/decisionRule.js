import {
  UpdatePolicy, ValidationError, appUuid, registrationIdentity, isAppIdentity, v7SecretsRefusal, v7RepoauthRefusal,
} from '@runonflux/flux-spec';
import { AppDecision } from '../domain/AppDecision.js';
import { authorizeAppEvent } from '../event/authorizeAppEvent.js';
import { verifierFromRecovered } from '../signature/verify.js';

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

/**
 * The node's chain state, as the rule asks it.
 * @typedef {object} DecisionChain
 * @property {(version: number) => (number|undefined)} activationHeight - the
 *   height a spec version is accepted from; undefined for a version never accepted.
 *   Version 9's is the height every v9 rule starts at
 * @property {(spec: object, at: PriceMoment) => Promise<bigint>} registrationFee - 0n
 *   when no price is in force
 * @property {(spec: object, at: PriceMoment) => Promise<boolean>} pricedAt - whether
 *   the spec's pricing regime has a price at the moment
 * @property {(spec: object, prevSpec: object, ctx: {at: PriceMoment, prevAt: PriceMoment,
 *   prevRegisteredAt: ?number, extend: boolean, recentEvents: () => Promise<object[]>})
 *   => Promise<bigint|null>} updateFee - priced at `at`, crediting the term the
 *   predecessor holds — it started at `prevRegisteredAt` and was bought at
 *   `prevAt`; null when the update is refused as a free one with the free
 *   allowance spent; a renewal (`extend`) is never free
 * @property {(spec: object, height: number) => Promise<?string>} entitlementRefusal -
 *   why the owner may not use the spec's features, or null
 * @property {(event: object, height: number) => string[]} updateSignersAt - who
 *   may sign an update besides the owner
 * @property {(height: number) => string[]} renewalSignersAt - who may sign a renewal
 * @property {(record: object) => Promise<object[]>} historicalV7SecretsBefore - the
 *   v7 secrets mined before a payment record, as v7SecretsRefusal reads them
 * @property {(record: object) => Promise<object[]>} historicalV7RepoauthBefore - the
 *   v7 repository credentials mined before a payment record, as v7RepoauthRefusal reads them
 * @property {(entry: DecisionEntry) => Promise<number>} blockTime - the entry's
 *   confirming block time
 * @property {(height: number) => Promise<number>} blockTimeAtHeight
 */

/**
 * The moment a message is priced at: its signed time in seconds, and the height
 * of the block that confirms its payment. A v1-v8 regime reads the height alone.
 * @typedef {{time: number, height: number}} PriceMoment
 */

/**
 * A stored message with everything the rule reads of it.
 * @typedef {object} DecisionEntry
 * @property {string} hash
 * @property {'registration'|'update'} type
 * @property {number} timestamp - the signed timestamp
 * @property {{txid: string, height: number, txIndex: number, valueSat: number,
 *   blockTime: ?number, voided?: boolean}} record - this node's payment record
 *   as the app messages hold it, its value as `valueSat` and its block time
 *   falling back to the message's `registeredAt`
 * @property {?object} spec - the parsed spec; null when it does not parse
 * @property {?object} event - the parsed event; null when the spec does not parse
 * @property {?string} contentHash - a v2 message's content hash
 * @property {string[]} signers - every address its signature recovers to
 * @property {?object} decision - its decision, once made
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
 * @returns {{prevAt: PriceMoment, prevRegisteredAt: number, signAfter: number}}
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

function momentOf(entry) {
  return priceMoment({ timestamp: entry.timestamp, height: entry.record.height });
}

function refused(entry, name, reason, fee = null) {
  return decisionFor(entry, name, { decision: REFUSED, reason, fee: fee === null ? null : String(fee) });
}

// Each sealed v7 component field: the spec's reader of it, the decider's chain
// query for its earlier uses, the rule that judges it, and the refusal it gives.
const SEALED_FIELDS = Object.freeze([
  {
    field: 'secrets', read: 'getComponentSecrets', earlier: 'historicalV7SecretsBefore', rule: v7SecretsRefusal, reason: 'secrets-conflict',
  },
  {
    field: 'repoauth', read: 'getComponentRepoauth', earlier: 'historicalV7RepoauthBefore', rule: v7RepoauthRefusal, reason: 'repoauth-conflict',
  },
]);

/**
 * What the app that holds this name carries in a sealed field in its applied
 * messages before index `i`: what an update of its own may keep, whoever it
 * names as owner.
 */
function ownSealedUses(entries, i, name, { field, read }) {
  const uses = [];
  for (let k = 0; k < i; k += 1) {
    const earlier = entries[k];
    if (earlier.decision?.decision !== APPLIED || typeof earlier.spec?.[read] !== 'function') continue;
    for (const component of earlier.spec[read]()) {
      uses.push({ appName: name, owner: earlier.spec.owner, [field]: component[field] });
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
 */
async function sealedFieldsRefusal(spec, { name, record, isRegistration, entries, i }, chain) {
  for (const sealed of SEALED_FIELDS) {
    const components = typeof spec[sealed.read] === 'function' ? spec[sealed.read]() : [];
    if (components.length === 0) continue;
    // eslint-disable-next-line no-await-in-loop
    const earlier = await chain[sealed.earlier](record);
    const ownUses = ownSealedUses(entries, i, name, sealed);
    for (const component of components) {
      const refusal = sealed.rule(
        {
          [sealed.field]: component[sealed.field], appName: name, owner: spec.owner, componentName: component.componentName, isRegistration,
        },
        { live: ownUses, earlier },
      );
      if (refusal) return sealed.reason;
    }
  }
  return null;
}

/** The latest applied entry before index `i`, or null. */
function latestApplied(entries, i) {
  for (let k = i - 1; k >= 0; k -= 1) {
    if (entries[k].decision?.decision === APPLIED) return entries[k];
  }
  return null;
}

/** The state a predecessor stands in, as the spec's term accessors read it. */
function standingState(entry) {
  return { height: entry.record.height, registeredAt: entry.decision.termStart };
}

/**
 * The confirming block's time of `entry`, where the term it is measured
 * against needs one: a term with a start (a v9 term) is measured in block
 * time; one without (a v1-v8 term) in heights, and asks for none.
 */
async function blockTimeAgainst(entry, standing, chain) {
  if (Number.isFinite(entry.record.blockTime)) return entry.record.blockTime;
  if (standing.decision.termStart === null) return null;
  return chain.blockTime(entry);
}

/** Where an update that bought a term starts it. */
async function newTermStart(entry, at, predecessor, chain) {
  // consensus: v9-update-term-starts-at-stamp
  if (entry.spec.version >= 9) return at.time;
  return blockTimeAgainst(entry, predecessor, chain);
}

/**
 * The applied updates to the app `uuid` before index `i`, stamped with their
 * confirming blocks' times: what the free-update limit counts. An earlier app
 * registered under the same name is another app, and its updates do not count.
 */
async function appliedUpdatesBefore(entries, i, chain, uuid) {
  const events = [];
  for (let k = 0; k < i; k += 1) {
    const earlier = entries[k];
    if (earlier.decision?.decision === APPLIED && earlier.type === UPDATE && earlier.decision.uuid === uuid) {
      // eslint-disable-next-line no-await-in-loop
      const blockTime = earlier.record.blockTime ?? await chain.blockTime(earlier);
      events.push({ type: 'fluxappupdate', timestamp: blockTime * 1000 });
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
  const entry = entries[i];
  const { record, spec } = entry;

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

  if (!spec) return refused(entry, name, 'invalid');
  // A name in an identity's form is reserved for identities, whatever version
  // the message is: the legacy classes tolerate it on read so history replays.
  if (isAppIdentity(spec.name)) return refused(entry, name, 'invalid');
  const activation = chain.activationHeight(spec.version);
  if (activation === undefined || record.height < activation) return refused(entry, name, 'not-activated');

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
      const clock = { currentHeight: record.height, tipBlockTime: await blockTimeAgainst(entry, standing, chain) };
      if (!standing.spec.isExpired(standingState(standing), clock)) return refused(entry, name, 'name-held');
      // For 30 days after the term ended only the app's last owner may take the
      // name again, judged at this block's time against the term's end, from
      // the v9 height on so that it never judges history.
      if (record.height >= chain.activationHeight(9) && !entry.signers.includes(standing.spec.owner)) {
        const ended = await standing.spec.termEndTime(standingState(standing), {
          ...clock, blockTimeAt: (height) => chain.blockTimeAtHeight(height),
        });
        if (clock.tipBlockTime - ended < NAME_HOLD_SECONDS) return refused(entry, name, 'name-reserved');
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

  const authorized = await authorizeAppEvent(entry.event, {
    verifyFn: verifierFromRecovered(entry.signers),
    previousState: {
      owner: predecessor.spec.owner,
      spec: predecessor.spec,
      contentHash: predecessor.contentHash,
    },
    updateSigners: chain.updateSignersAt(entry.event, record.height),
    renewalSigners: chain.renewalSignersAt(record.height),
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
  const extend = entry.event?.extend === true;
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
      : await newTermStart(entry, at, predecessor, chain),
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
 * @returns {Promise<{decisions: AppDecision[], blocked: ?{hash: string, error: Error}}>}
 *   the decisions made, in order, and the message the walk stopped before
 */
export async function decideName({
  name, entries, from, chain,
}) {
  const decisions = [];
  const walked = entries.map((entry, index) => (index < from ? entry : { ...entry, decision: null }));
  for (let i = from; i < walked.length; i += 1) {
    let decision;
    try {
      // eslint-disable-next-line no-await-in-loop
      decision = await decideOne(walked, i, name, chain);
    } catch (error) {
      if (!(error instanceof ValidationError)) return { decisions, blocked: { hash: walked[i].hash, error } };
      decision = refused(walked[i], name, 'invalid');
    }
    walked[i] = { ...walked[i], decision };
    decisions.push(decision);
  }
  return { decisions, blocked: null };
}

/** @import { PermanentAppMessage } from './types.js' */
/** @import { SpecState } from './types.js' */
/** @import { SpecTransition } from './types.js' */
/** @import { SpecDocument } from '@runonflux/flux-spec' */

/**
 * Which spec each app message replaced.
 *
 * An app's history on chain is a sequence of messages under one name, and most
 * questions about a change are questions about a PAIR: what was current, and
 * what replaced it. Update pricing asks it to apportion a refund; so does
 * anything asking what an owner altered, when a resource total moved, or how
 * long a version actually lived.
 *
 * The pairing is the part that is easy to get wrong, and it is wrong in a quiet
 * way. The obvious reading — pair every message with the app's REGISTRATION —
 * is correct only for an app updated once, and every consumer that got it wrong
 * would get plausible numbers everywhere else.
 *
 * So one implementation, published, rather than a copy per consumer. It is
 * exported from `/testing` because its input is a corpus of permanent messages
 * — something a suite or an analysis holds, not something a node has to hand.
 *
 * @param {PermanentAppMessage[]} messages - permanent app messages, in any order
 * @returns {SpecTransition[]}
 */
export function specTransitions(messages) {
  if (!Array.isArray(messages)) {
    throw new TypeError(`specTransitions: messages must be an array, got ${typeof messages}`);
  }

  /** @param {PermanentAppMessage} message */
  const specOf = (message) => message.appSpecifications || message.zelAppSpecifications;

  // By height, then by the signed timestamp within a block, which is the order
  // both pricing regimes read; the hash last, only to keep the sort total so two
  // runs over one corpus produce the same list. A transition is defined by what
  // was current when the next message landed.
  /** @type {Array<{message: PermanentAppMessage, spec: SpecDocument}>} */
  const ordered = [];
  for (const message of messages) {
    const spec = specOf(message);
    if (spec && typeof spec.name === 'string' && typeof message.height === 'number') ordered.push({ message, spec });
  }
  ordered.sort(({ message: a }, { message: b }) => (a.height - b.height)
    || ((a.timestamp ?? 0) - (b.timestamp ?? 0))
    || String(a.hash).localeCompare(String(b.hash)));

  // `expire` is absent on v1-v5, which have no such field. Null rather than
  // omitted so every row has one shape and absent cannot be misread as zero.
  /**
   * @param {PermanentAppMessage} message
   * @param {SpecDocument} spec - the message's spec
   * @returns {SpecState}
   */
  const stateOf = (message, spec) => ({
    height: message.height,
    expire: typeof spec.expire === 'number' ? spec.expire : null,
    version: spec.version,
  });

  /** @type {Map<string, SpecState>} */
  const current = new Map();
  /** @type {SpecTransition[]} */
  const transitions = [];
  for (const { message, spec } of ordered) {
    const previous = current.get(spec.name);
    // An app's first message is its registration: nothing is being replaced, so
    // it is not a transition.
    if (previous) {
      transitions.push({ name: spec.name, from: previous, to: stateOf(message, spec) });
    }
    current.set(spec.name, stateOf(message, spec));
  }
  return transitions;
}

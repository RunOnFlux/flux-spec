import { APP_EVENT_TYPE, isAppEventType } from './appEventType.js';
import { UpdatePolicy } from '../UpdatePolicy.js';

/**
 * The unsigned message that registers or updates an app with `spec`, built as
 * its version builds its message (the version class's `message`): an AppEvent
 * (envelope version 2) for v9; an AppEventLegacy (envelope version 1) for
 * v1-v8. Either answers `signaturePayload`, the text the owner signs,
 * `verifyRequest()`, what a node checks it with first, and
 * `submission(signature)`, the message a node takes.
 *
 * A private spec — the OpenedSpec of one — is sealed as its message is built,
 * through the channel its version's private form travels, so its message
 * carries the sealed spec and nothing that would publish its contents. A spec
 * already sealed is what a message carries, not what one is built from, and is
 * refused.
 *
 * An update names the registration it replaces and the height it is built at,
 * and says whether it buys a new term. One that buys none keeps the term it
 * replaces, each version in its own way: a v9 message says so in its `extend`
 * flag; a v1-v8 message carries the blocks left to that term's end.
 *
 * @param {import('../spec/types.js').MessageFields & {seal?: import('../spec/types.js').MessageSeal|undefined}} fields -
 *   the message's fields, and `seal`: for a private spec, the seal its view
 *   mechanism takes
 * @returns {Promise<import('./AppEvent.js').AppEvent | import('./AppEventLegacy.js').AppEventLegacy>} the
 *   version's unsigned message
 */
export async function appEventFor(fields) {
  const { type, spec, seal } = fields;
  if (!isAppEventType(type)) throw new TypeError(`appEventFor: type is an APP_EVENT_TYPE, not ${String(type)}`);
  if (spec === null || typeof spec !== 'object' || typeof spec._versionClass !== 'function') {
    throw new TypeError('appEventFor: spec is a spec flux-spec built, cleartext or the OpenedSpec of a private one');
  }
  if (spec.sealed) {
    throw new TypeError('appEventFor: this spec is already sealed; a message is built from the readable spec, or the OpenedSpec of a private one, and seals it');
  }
  const message = messageFields(fields);
  const builder = spec._versionClass().message;
  if (!(spec.isEncrypted && !spec.sealed)) {
    if (seal !== undefined) throw new Error('appEventFor: only a private spec is sealed');
    return builder.build(message);
  }
  if (!builder.seal) throw new Error(`appEventFor: no seal for a spec viewed by ${spec.viewMechanism}`);
  if (seal === undefined) {
    throw new Error('appEventFor: a private spec is carried sealed; pass the seal its viewMechanism takes');
  }
  return builder.seal(message, seal);
}

/**
 * A message's fields, checked: a registration states no term of its own; an
 * update says whether it buys one, names the registration it replaces, which
 * it must be a compatible update of, and the height it is built at.
 *
 * @param {import('../spec/types.js').MessageFields} fields
 * @returns {import('../spec/types.js').MessageFields}
 */
function messageFields(fields) {
  const { type, spec, timestamp } = fields;
  if (type === APP_EVENT_TYPE.REGISTER) {
    for (const name of ['extend', 'updating', 'height']) {
      if (name in fields) throw new TypeError(`appEventFor: a registration always buys its term and takes no ${name}`);
    }
    return { type, spec, timestamp };
  }
  const { extend, updating, height } = /** @type {import('../spec/types.js').UpdateFields} */ (fields);
  if (typeof extend !== 'boolean') throw new TypeError('appEventFor: an update says whether it buys a new term: extend is true or false');
  if (updating === null || typeof updating !== 'object' || !('expiresAtHeight' in updating) || !updating.spec) {
    throw new TypeError('appEventFor: an update names the registration it replaces (updating: a RegisteredSpec)');
  }
  if (!Number.isSafeInteger(height) || height < 0) throw new TypeError('appEventFor: an update states the chain height it is built at');
  UpdatePolicy.assertCompatible(updating.spec, spec);
  return {
    type, spec, timestamp, extend, updating, height,
  };
}

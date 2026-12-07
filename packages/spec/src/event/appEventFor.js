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
 * @param {import('../spec/types.js').MessageFields & {seal?: import('../spec/types.js').MessageSeal|undefined}} fields -
 *   the message's fields, and `seal`: for a private
 *   spec, the seal its channel takes: under the RSA wrap a
 *   RsaWrapProvider for the node key the app is sealed to; under the
 *   HPKE view a TransportCryptoProvider and the AttestedTransportKey it seals to
 * @returns {Promise<import('./AppEvent.js').AppEvent | import('./AppEventLegacy.js').AppEventLegacy>} the
 *   version's unsigned message
 */
export async function appEventFor({
  type, spec, timestamp, extend, seal,
}) {
  if (spec === null || typeof spec !== 'object' || typeof spec._versionClass !== 'function') {
    throw new TypeError('appEventFor: spec is a spec flux-spec built, cleartext or the OpenedSpec of a private one');
  }
  if (spec.sealed) {
    throw new TypeError('appEventFor: this spec is already sealed; a message is built from the readable spec, or the OpenedSpec of a private one, and seals it');
  }
  const builder = spec._versionClass().message;
  const fields = {
    type, spec, timestamp, extend,
  };
  if (!(spec.isEncrypted && !spec.sealed)) {
    if (seal !== undefined) throw new Error('appEventFor: only a private spec is sealed');
    return builder.build(fields);
  }
  if (!builder.seal) throw new Error(`appEventFor: no seal for a spec viewed by ${spec.viewMechanism}`);
  if (seal === undefined) {
    throw new Error('appEventFor: a private spec is carried sealed; pass the seal its viewMechanism takes');
  }
  return builder.seal(fields, seal);
}

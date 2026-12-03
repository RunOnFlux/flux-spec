import { messageBuilderFor } from '../spec/FluxAppSpecBase.js';

/**
 * The unsigned message that registers or updates an app with `spec`, built as
 * its version registered (FluxAppSpecBase.registerMessage): an AppEvent
 * (envelope version 2) for v9, registered here; an AppEventLegacy (envelope
 * version 1) for v1-v8, registered by flux-spec-backend. Either answers
 * `signaturePayload`, the text the owner signs, `verifyRequest()`, what a node
 * checks it with first, and `submission(signature)`, the message a node takes.
 *
 * A private spec — the OpenedSpec of one — is sealed as its message is built,
 * through the channel its version's private form travels, so its message
 * carries the sealed spec and nothing that would publish its contents.
 *
 * @param {import('../spec/types.js').MessageFields & {seal?: import('../spec/types.js').MessageSeal}} fields -
 *   the message's fields, and `seal`: for a private
 *   spec, the seal its channel takes: under the enterprise key an
 *   EnterpriseSealProvider for the node key the app is sealed to; under the
 *   HPKE view a TransportCryptoProvider and the AttestedTransportKey it seals to
 * @returns {Promise<import('../types.js').AppMessage>} the version's unsigned message
 */
export async function appEventFor({
  type, spec, timestamp, extend, seal,
}) {
  const builder = messageBuilderFor(spec.version);
  if (!builder) {
    throw new Error(
      `appEventFor: no message is registered for a version ${spec.version} spec; `
      + 'v1-v8 messages are registered by @runonflux/flux-spec-backend',
    );
  }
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

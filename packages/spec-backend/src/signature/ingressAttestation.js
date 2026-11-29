/**
 * Ingress attestation — the message an ingress node signs to record where an
 * app registration/update entered the network.
 *
 * When an owner submits a register/update to a node's API, only that node can
 * see the submitter's source address; the signed app message never carries it
 * and it cannot (the address is unknown when the owner signs, and differs per
 * node). The ingress node therefore signs a separate attestation binding the
 * app-message hash to what it observed, so any node can later verify that this
 * specific node saw this submission from this source.
 *
 * The observed source address and the client-asserted headers are sealed to a
 * fluxteam key (see ingressSeal.js) before they ever leave the ingress node, so
 * they travel and rest as ciphertext. The node signs over that SEALED envelope,
 * not the plaintext: every node can verify the attestation is intact and
 * un-tampered, but only fluxteam can decrypt what was observed.
 *
 * The domain prefix prevents this signature from being replayed into another
 * protocol that signs raw strings. The payload is a domain-prefixed JSON array
 * in a fixed field order over the envelope's fields, so the signature binds the
 * exact ciphertext the node produced.
 */
export const INGRESS_ATTEST_DOMAIN = 'FLUX_INGRESS_ATTEST_v1';

/** Length caps for client-asserted header fields, enforced at capture before sealing. */
export const USER_AGENT_MAX = 512;
export const FORWARDED_FOR_MAX = 512;

/**
 * The most an attestation may weigh on the wire.
 *
 * Derived, not chosen. An attestation arrives from other nodes — a peer hands one to
 * `IngressAttestation.deserialize` — and everything in it is bounded already, because
 * the plaintext a capture site seals is bounded: an IP, a port, and the two asserted
 * headers truncated to the caps above. At those caps the whole document measures
 * 2,060 bytes:
 *
 *   hash        64   sha256 hex
 *   node       130   uncompressed secp256k1 pubkey hex
 *   signature   88   base64 recoverable signature
 *   observedAt  13   ms epoch
 *   envelope    v 1 + alg 24 + kid 8 + epk 44 + n 32
 *   ct       1,548   base64 of USER_AGENT_MAX + FORWARDED_FOR_MAX + ip + port + JSON
 *
 * 4096 leaves close to 2x over that, for a longer key id or a field yet to be added,
 * and still refuses the megabyte a peer can send today. Raising either header cap
 * raises the ciphertext and eventually this; `IngressAttestation.test.js` builds the
 * largest legitimate attestation and fails here rather than in production.
 */
export const MAX_INGRESS_ATTESTATION_BYTES = 4096;

/**
 * Build the exact string an ingress node signs for an attestation.
 *
 * Both the attesting node (when signing) and any verifying node must construct
 * this identically. The signature covers the sealed envelope's fields, binding
 * the attestation to that specific ciphertext without needing to decrypt it.
 *
 * @param {Object} fields
 * @param {string} fields.hash - the app-message hash this attests to
 * @param {number} fields.observedAt - ingress node clock (ms epoch)
 * @param {string} fields.node - ingress node public key (the attestor)
 * @param {Object} [fields.sealed] - the sealed envelope { v, alg, kid, epk, n, ct }
 * @returns {string}
 */
export function buildIngressAttestMessage(fields) {
  const {
    hash, observedAt, node, sealed = {},
  } = fields;
  return INGRESS_ATTEST_DOMAIN + JSON.stringify([
    hash,
    observedAt,
    node,
    sealed.v ?? null,
    sealed.alg ?? null,
    sealed.kid ?? null,
    sealed.epk ?? null,
    sealed.n ?? null,
    sealed.ct ?? null,
  ]);
}

/**
 * The two channels a private spec travels, one per generation. A version that
 * can be private seals with one and is read back over the same one, so a
 * cleartext spec and its sealed form give the same answer.
 *
 * HPKE_VIEW: the owner signs the cleartext's content hash and the submission
 * is sealed to the network's attested transport key; the node seals it for
 * storage. A viewer presents a throwaway key the owner signed, and the node
 * re-seals the cleartext to it; the storage key never leaves the node. v9.
 *
 * RSA_WRAP: the owner seals the spec under a one-off AES key wrapped with the
 * node's RSA key for that app and owner, before signing, and the signature covers
 * the sealed form. A viewer presents a one-off key wrapped the same way, which the
 * node re-encrypts the payload to. v8; on the wire, the `enterprise` field and the
 * `enterprise-key` header.
 *
 * Values are this library's contract, not any HTTP header. A client maps them
 * to the routes and headers it uses, and that mapping lives in the client.
 */
export const VIEW_MECHANISM = Object.freeze({
  HPKE_VIEW: 'hpke-view',
  RSA_WRAP: 'rsa-wrap',
});

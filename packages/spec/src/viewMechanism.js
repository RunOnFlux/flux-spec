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
 * ENTERPRISE_KEY: the owner seals the spec to a node key for that owner and app
 * before signing, and the signature covers the sealed form. A viewer presents
 * a one-off key the node re-encrypts the payload to. v8.
 *
 * Values are this library's contract, not any HTTP header. A client maps them
 * to the routes and headers it uses, and that mapping lives in the client.
 */
export const VIEW_MECHANISM = Object.freeze({
  HPKE_VIEW: 'hpke-view',
  ENTERPRISE_KEY: 'enterprise-key',
});

# @runonflux/flux-spec-crypto

Seal and open providers for the formats [`@runonflux/flux-spec`](https://www.npmjs.com/package/@runonflux/flux-spec) defines.

`@runonflux/flux-spec` owns every answer the network must agree on — hashes, signature checks, canonical forms, envelope formats — and the provider interfaces (`CryptoProvider`, `TransportCryptoProvider`). This package owns the operations that need a key the library does not hold: implementations of those interfaces, and signing a message with an owner's key. Providers backed by a node's own keys live in FluxOS.

```
npm install @runonflux/flux-spec-crypto
```

ESM only, Node 24+, and browser-safe. Depends on `@runonflux/flux-spec`.

## Providers

| Provider | Implements | Seals |
|---|---|---|
| `RsaWrapProvider` | `CryptoProvider` | a v8 private app's contents, from a client, to the node key `/apps/getpublickey` returns for an app and owner. Pass it as the seal of the private spec's message (`appEventFor`), sealed to the owner the spec names. It also reads the app back as its owner: `viewKey()` is the `enterprise-key` header, under the app's original owner's key, and it opens what the node answers. |
| `HpkeTransportProvider` | `TransportCryptoProvider` | a client's v9 transport channel: a submission sealed to a node's attested key (`verifyTransportPubkeyAttestation`), and a view the node seals to the provider's throwaway key, which the owner signs (`buildViewerKeyMessage`) and the request carries. `HpkeTransportProvider.create()` makes one; `publicKey` is that key. On `@hpke/core`, as the node is. |
| `X25519SealProvider` | `SealProvider` | sealed boxes (`x25519-xchacha20poly1305`): the ingress attestation note and the playground audit record, to the fluxteam key. |

```js
import { APP_EVENT_TYPE, appEventFor } from '@runonflux/flux-spec';
import { RegisteredSpec, versionClassFor } from '@runonflux/flux-spec-backend';
import { RsaWrapProvider } from '@runonflux/flux-spec-crypto';

// Seal a private v8 spec into its message, to the key for the owner the spec names.
const spec = versionClassFor(document.version).fromPrivateSubmission(document, { purpose, chain, height });
const message = await appEventFor({
  type: APP_EVENT_TYPE.REGISTER, spec, timestamp, seal: { provider: await RsaWrapProvider.fromPublicKey(ownerKey) },
});

// Read it back as its owner, with the key for its original owner (GET /apps/apporiginalowner/:name).
const viewer = await RsaWrapProvider.fromPublicKey(originalOwnerKey);
const answer = await get(`/apps/appspecifications/${name}/true`, { headers: { 'enterprise-key': await viewer.viewKey() } });
const opened = await RegisteredSpec.deserialize(answer, { chain }).spec.decrypt(viewer);   // the owner's OpenedSpec
```

## The node's half of the transport channel

A node opens a v9 submission in two steps, split so the spec's bytes never reach the holder of its transport key: `exportSubmissionKey({ privateKey, encapsulatedKey })` derives the per-submission AES key, and `openSubmission({ envelope, aad, key })` opens the ciphertext with it. `sealView({ plaintext, aad, publicKey, info })` seals a node's answer to a viewer's key. FluxOS's transport provider opens and seals through these, so a client and a node agree on the channel by running the same code.

## Signing a message with an owner key

`signBtcMessage(message, privateKey, { compressed })` signs a message the way an app owner's wallet does: a Bitcoin-format message signature over `@runonflux/flux-spec`'s digest (`btcMagicHash`), the form every node checks an owner's signature in. It is deterministic (RFC 6979) and low-S. `privateKeyFromWif(wif)` reads a mainnet WIF into the key and whether its address is of the compressed public key.

```js
import { privateKeyFromWif, signBtcMessage } from '@runonflux/flux-spec-crypto';

const { privateKey, compressed } = privateKeyFromWif(ownerWif);
const signature = signBtcMessage(signaturePayload, privateKey, { compressed });
```

## Testing against the flux-spec family

`@runonflux/flux-spec-crypto/testing` exports `InsecureTestCryptoProvider` (v9's sealed shape) and `InsecureLegacyTestCryptoProvider` (v8's single `enterprise` blob): real AES-256-GCM under a fixed key published in this package. They exist so a test can build real sealed specs without reimplementing the wire shape or the AAD binding. Never seal anything real with them; they are unreachable from the main entry.

`TestTransportNode` is an ArcaneOS node's side of the transport channel for testing a client against: it offers a transport key attested on its own test chain (`chain`, mainnet's rules) as `/apps/transportpubkey` answers it, opens submissions and seals views with the node functions above.

`buildSessionGrantVectors()` builds `@runonflux/flux-spec`'s `vectors/sessionGrants.json` from fixed seeds, byte for byte (`npm run generate:session-grant-vectors` in this package). Every key it uses is public.

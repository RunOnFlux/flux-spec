import { expect } from 'chai';
import fs from 'node:fs';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { p256 } from '@noble/curves/nist.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  NODE_REPORT_LINE, contentDigest, parseLine, parseRequestSignature, parseSessionKey, requestSignatureBase, splitSignedUrl,
} from '@runonflux/flux-spec';
import {
  signEthMessage, ethAddressOf, lowSP256Signature, rawSessionSigner, signSessionRequest, signSessionUrl, buildNodeReport,
} from '../src/index.js';
import { buildSessionGrantVectors } from '../src/testing/index.js';

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 7);
const sValue = (/** @type {Uint8Array} */ sig) => BigInt(`0x${Buffer.from(sig.subarray(32)).toString('hex')}`);

describe('session grant signing', () => {
  it('signs as personal_sign does: the signature recovers the key\'s address over the EIP-191 digest', () => {
    const message = 'flux-session-revoke v1 network=mainnet fluxid=0x00 before=1';
    const hex = signEthMessage(message, KEY);
    const bytes = Buffer.from(hex.slice(2), 'hex');
    expect(bytes).to.have.length(65);
    expect([27, 28]).to.include(bytes[64]);
    const body = Buffer.from(message, 'utf8');
    const digest = keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${body.length}`), body]));
    const v = bytes[64];
    if (v === undefined) expect.fail('the signature has no recovery byte');
    const recovered = secp256k1.recoverPublicKey(Uint8Array.from([v - 27, ...bytes.subarray(0, 64)]), digest, { prehash: false });
    const address = `0x${Buffer.from(keccak_256(secp256k1.Point.fromBytes(recovered).toBytes(false).subarray(1)).subarray(-20)).toString('hex')}`;
    expect(address).to.equal(ethAddressOf(KEY));
    expect(signEthMessage(message, KEY)).to.equal(hex);
  });

  it('turns a high-S P-256 signature into its low-S twin, which verifies, and leaves a low one alone', () => {
    const message = new TextEncoder().encode('a request');
    const low = p256.sign(message, KEY, { prehash: true, lowS: true });
    const high = Uint8Array.from(low);
    const s = N - sValue(low);
    Buffer.from(s.toString(16).padStart(64, '0'), 'hex').copy(Buffer.from(high.buffer, high.byteOffset + 32, 32));
    expect(sValue(high) > N / 2n).to.equal(true);
    expect([...lowSP256Signature(high)]).to.deep.equal([...low]);
    expect(lowSP256Signature(low)).to.equal(low);
    expect(p256.verify(lowSP256Signature(high), message, p256.getPublicKey(KEY, false), { prehash: true, lowS: true })).to.equal(true);
  });

  it('a signed request and a signed URL carry a signature over the base the verifier rebuilds', async () => {
    /** @type {Array<'Ed25519' | 'P-256'>} */
    const curves = ['Ed25519', 'P-256'];
    for (const crv of curves) {
      const signer = rawSessionSigner(crv, KEY);
      const key = parseSessionKey(signer.key);
      if (!key) expect.fail(`the ${crv} signer's key does not parse`);
      /**
       * @param {string} base
       * @param {Uint8Array} sig
       */
      const verify = (base, sig) => (crv === 'Ed25519'
        ? ed25519.verify(sig, new TextEncoder().encode(base), key.publicKey)
        : p256.verify(sig, new TextEncoder().encode(base), key.publicKey, { prehash: true, lowS: true }));
      const headers = await signSessionRequest(
        { method: 'POST', target: '/apps/appexec', body: new Uint8Array([1, 2, 3]), fluxTarget: '1.2.3.4:16127' },
        { signer, created: 1, nonce: 'AAECAwQFBgcICQoLDA0ODw', credential: { grant: 'g', sig: 's' } },
      );
      const parsed = parseRequestSignature(headers['signature-input'], headers.signature);
      if (!parsed) expect.fail('the request signature does not parse');
      expect(parsed.params.keyid).to.equal(key.thumbprint);
      const base = requestSignatureBase({ method: 'POST', target: '/apps/appexec', headers }, parsed.params);
      expect(verify(base, parsed.signature)).to.equal(true);
      const url = await signSessionUrl(
        { target: '/apps/downloadfile/a/b/c', fluxTarget: '1.2.3.4:16127' },
        { signer, created: 1, nonce: 'AAECAwQFBgcICQoLDA0ODw', credential: { grant: 'g', sig: 's' } },
      );
      const split = splitSignedUrl(url);
      if (!split) expect.fail('the signed URL does not split');
      expect(split.target).to.equal('/apps/downloadfile/a/b/c?flux-target=1.2.3.4%3A16127');
      const urlParsed = parseRequestSignature(split.credential.signatureInput, split.credential.signature, 'url');
      if (!urlParsed) expect.fail('the URL signature does not parse');
      expect(verify(requestSignatureBase({ method: 'GET', target: split.target }, urlParsed.params, 'url'), urlParsed.signature)).to.equal(true);
    }
  });

  it('a node report names the node, the body\'s digest and the time, with a fresh nonce each time', () => {
    const node = `${'ab'.repeat(32)}:0`;
    const digest = contentDigest(new TextEncoder().encode('[{"event":"login"}]'));
    const first = buildNodeReport({ network: 'mainnet', node, digest, now: 1764316800000 });
    const second = buildNodeReport({ network: 'mainnet', node, digest, now: 1764316800000 });
    const fields = parseLine(first, NODE_REPORT_LINE)?.fields;
    expect(fields).to.include({ network: 'mainnet', node, issued: 1764316800000, digest });
    expect(second).to.not.equal(first);
    expect(() => buildNodeReport({ network: 'mainnet', node: node.toUpperCase(), digest })).to.throw(TypeError);
  });

  it('the generator remakes vectors/sessionGrants.json byte for byte', async () => {
    const committed = fs.readFileSync(new URL('../../spec/vectors/sessionGrants.json', import.meta.url), 'utf8');
    expect(`${JSON.stringify(await buildSessionGrantVectors(), null, 2)}\n`).to.equal(committed);
  });
});

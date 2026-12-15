import { assert, expect } from 'chai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import {
  GRANT_LINE, GRANT_REVOKE_LINE, TEAM_APPROVAL_LINE, DELEGATION_LINE, DELEGATION_REVOKE_LINE, SOCKET_LINE,
  APP_INSTRUCTION_LINE, NODE_REPORT_LINE, APP_CHANGES, buildLine, parseLine, isNonce, approvalRequest, encodeTargetProof, parseTargetProof,
  buildAuthorization, parseAuthorization, requestSignatureBase, requestSignatureFields, parseRequestSignature,
  splitSignedUrl, signedUrl, NETWORKS, DELEGATION_SCOPES, isSessionNetwork, isDelegationScope, isAppChange,
  SESSION_LIMITS,
} from '../src/sessionGrant.js';
import { canonicalJwk, jwkThumbprint, parseSessionKey, encodeSessionKey } from '../src/jwkThumbprint.js';
import { contentDigest, contentDigestFromHash, parseContentDigest, EMPTY_CONTENT_DIGEST } from '../src/contentDigest.js';
import { targetsRoot, targetsProofs, verifyTargetProof } from '../src/merkleTree.js';
import { encodeBase64url, decodeBase64url } from '../src/base64.js';

const OWNER = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const OTHER = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
const ETH = '0x9b2bd3acf5b4dc4a4b7a5f2b7c6b1f0c8c8e8d1a';
const THUMB = 'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k';
const NONCE = 'AAECAwQFBgcICQoLDA0ODw';
const REGISTRATION = 'cd'.repeat(32);
const OUTPOINT = `${'ef'.repeat(32)}:1`;

/**
 * The bytes of a base64url text the test knows to be well formed.
 * @param {string} text
 */
const decoded = (text) => {
  const bytes = decodeBase64url(text);
  assert.exists(bytes, `${text} is base64url`);
  return bytes;
};

/**
 * The fields of `text` when it parses, as a line of any type, to an app instruction.
 * @param {unknown} text
 */
const instructionFields = (text) => {
  const parsed = parseLine(text);
  return parsed?.type === APP_INSTRUCTION_LINE ? parsed.fields : undefined;
};

/** @typedef {import('../src/types.js').LineFieldsByType} LineFieldsByType */
/**
 * A line type, its fields, and the one text they build.
 * @template {keyof LineFieldsByType} K
 * @typedef {[K, LineFieldsByType[K], string]} LineCase
 */

describe('session grant lines', () => {
  /**
   * @type {[LineCase<typeof GRANT_LINE>, LineCase<typeof GRANT_REVOKE_LINE>, LineCase<typeof TEAM_APPROVAL_LINE>,
   *   LineCase<typeof DELEGATION_LINE>, LineCase<typeof DELEGATION_REVOKE_LINE>, LineCase<typeof SOCKET_LINE>,
   *   LineCase<typeof APP_INSTRUCTION_LINE>, LineCase<typeof APP_INSTRUCTION_LINE>, LineCase<typeof NODE_REPORT_LINE>]}
   */
  const cases = [
    [GRANT_LINE, { network: 'mainnet', fluxid: OWNER, key: THUMB, issued: 1764316800000, expires: 1764403200000 },
      `flux-session-grant v1 network=mainnet fluxid=${OWNER} key=${THUMB} issued=1764316800000 expires=1764403200000`],
    [GRANT_REVOKE_LINE, { network: 'testnet', fluxid: ETH, before: 1764316800000 },
      `flux-session-revoke v1 network=testnet fluxid=${ETH} before=1764316800000`],
    [TEAM_APPROVAL_LINE, {
      network: 'mainnet', fluxid: OWNER, key: THUMB, id: NONCE, request: 'POST /flux/restart?x=1', digest: EMPTY_CONTENT_DIGEST,
      targets: 2, root: 'ab'.repeat(32), issued: 1, expires: 900001,
    }, `flux-team-approval v1 network=mainnet fluxid=${OWNER} key=${THUMB} id=${NONCE} request="POST /flux/restart?x=1" digest=${EMPTY_CONTENT_DIGEST} targets=2 root=${'ab'.repeat(32)} issued=1 expires=900001`],
    [DELEGATION_LINE, { network: 'mainnet', fluxid: OWNER, to: OTHER, app: 'my-App1', scope: 'view,files', id: NONCE, issued: 0, expires: 10 },
      `flux-delegation v1 network=mainnet fluxid=${OWNER} to=${OTHER} app=my-App1 scope=view,files id=${NONCE} issued=0 expires=10`],
    [DELEGATION_REVOKE_LINE, { network: 'mainnet', fluxid: OWNER, id: NONCE, issued: 5, expires: 10 },
      `flux-delegation-revoke v1 network=mainnet fluxid=${OWNER} id=${NONCE} issued=5 expires=10`],
    [SOCKET_LINE, { target: '1.2.3.4:16127', namespace: '/terminal', issued: 1764316800000, nonce: NONCE },
      `flux-socket v1 target=1.2.3.4:16127 namespace=/terminal issued=1764316800000 nonce=${NONCE}`],
    [APP_INSTRUCTION_LINE, { network: 'mainnet', fluxid: OWNER, app: 'my-App1', registration: REGISTRATION, change: 'stopped', force: true, date: 1764316800000 },
      `flux-app-instruction v1 network=mainnet fluxid=${OWNER} app=my-App1 registration=${REGISTRATION} change=stopped force=true date=1764316800000`],
    [APP_INSTRUCTION_LINE, { network: 'mainnet', fluxid: ETH, app: 'my-App1', registration: REGISTRATION, component: 'web', change: 'reinstall', date: 1 },
      `flux-app-instruction v1 network=mainnet fluxid=${ETH} app=my-App1 registration=${REGISTRATION} component=web change=reinstall date=1`],
    [NODE_REPORT_LINE, { network: 'labnet', node: OUTPOINT, issued: 1764316800000, nonce: NONCE, digest: EMPTY_CONTENT_DIGEST },
      `flux-node-report v1 network=labnet node=${OUTPOINT} issued=1764316800000 nonce=${NONCE} digest=${EMPTY_CONTENT_DIGEST}`],
  ];

  for (const [type, fields, text] of cases) {
    it(`${type}: builds the one text and parses it back to the same fields`, () => {
      expect(buildLine(type, fields)).to.equal(text);
      expect(parseLine(text, type)).to.deep.equal({ type, fields });
    });
  }

  it('a team approval\'s digest may be absent, and the line is then without it', () => {
    const fields = { ...cases[2][1] };
    delete fields.digest;
    const text = buildLine(TEAM_APPROVAL_LINE, fields);
    expect(text).to.not.include('digest=');
    expect(parseLine(text)?.fields).to.deep.equal(fields);
  });

  it('refuses another order, an unknown or repeated field, a missing field, or a value outside its form', () => {
    const grant = cases[0][2];
    const refused = [
      grant.replace(`fluxid=${OWNER} key=${THUMB}`, `key=${THUMB} fluxid=${OWNER}`),
      `${grant} extra=1`,
      `${grant} expires=1`,
      grant.replace(' issued=1764316800000', ''),
      grant.replace('network=mainnet', 'network=regtest'),
      grant.replace('issued=1764316800000', 'issued=01764316800000'),
      grant.replace('issued=1764316800000', 'issued=99999999999999999'),
      grant.replace(OWNER, ETH.toUpperCase().replace('0X', '0x')),
      grant.replace(OWNER, '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'),
      grant.replace(THUMB, `${THUMB}A`),
      grant.replace('expires', ' expires'),
      grant.replace(' v1 ', ' v2 '),
      `${grant} `,
      grant.replace('mainnet', 'mainnét'),
      // A login phrase: a millisecond timestamp and then random text, no prefix.
      `1764316800000${THUMB}`,
    ];
    for (const text of refused) expect(parseLine(text), text).to.equal(null);
    expect(parseLine(cases[0][2], GRANT_REVOKE_LINE)).to.equal(null);
    expect(parseLine(cases[3][2].replace('scope=view,files', 'scope=files,view'))).to.equal(null);
    expect(parseLine(cases[3][2].replace('scope=view,files', 'scope=view,view'))).to.equal(null);
    expect(parseLine(cases[3][2].replace('scope=view,files', 'scope=admin'))).to.equal(null);
    expect(parseLine(cases[3][2].replace('app=my-App1', 'app=-bad'))).to.equal(null);
    expect(parseLine(cases[2][2].replace('"POST /flux/restart?x=1"', '"post /flux/restart"'))).to.equal(null);
    expect(parseLine(cases[2][2].replace('"POST /flux/restart?x=1"', '"POST /a b"'))).to.equal(null);
    expect(parseLine(cases[2][2].replace('targets=2', 'targets=0'))).to.equal(null);
    expect(parseLine(cases[5][2].replace(NONCE, `${NONCE.slice(0, 21)}x`))).to.equal(null);
  });

  it('an app instruction names one change, writes force only when true, forces only a stop, and removes only the whole app', () => {
    /**
     * @param {string} change
     * @param {string} [extra]
     */
    const line = (change, extra = '') => `flux-app-instruction v1 network=mainnet fluxid=${OWNER} app=a registration=${REGISTRATION} change=${change}${extra} date=5`;
    for (const change of APP_CHANGES) expect(instructionFields(line(change))?.change).to.equal(change);
    expect(APP_CHANGES).to.deep.equal(['running', 'stopped', 'restart', 'bounce', 'redeploy', 'reinstall', 'remove']);
    const base = { network: 'mainnet', fluxid: OWNER, app: 'a', registration: REGISTRATION, change: 'stopped', date: 5 };
    expect(buildLine(APP_INSTRUCTION_LINE, { ...base, force: false })).to.equal(line('stopped'));
    for (const text of [
      line('pause'),
      line('stopped', ' force=false'),
      line('stopped', ' force=1'),
      line('restart', ' force=true'),
      line('stopped', ' hard=true'),
      line('redeploy', ' hard=true'),
      line('running', ' force=true'),
      line('remove').replace(' change=remove', ' component=web change=remove'),
      line('stopped').replace(REGISTRATION, REGISTRATION.toUpperCase()),
      line('stopped').replace(REGISTRATION, REGISTRATION.slice(2)),
      line('stopped').replace(' date=5', ''),
      line('stopped').replace('app=a registration', 'registration'),
    ]) expect(parseLine(text), text).to.equal(null);
    expect(() => buildLine(APP_INSTRUCTION_LINE, { ...base, change: 'restart', force: true })).to.throw(TypeError);
    expect(() => buildLine(APP_INSTRUCTION_LINE, { ...base, hard: true })).to.throw(TypeError);
    expect(() => buildLine(APP_INSTRUCTION_LINE, { ...base, force: 'true' })).to.throw(TypeError);
    expect(() => buildLine(APP_INSTRUCTION_LINE, { ...base, change: 'remove', component: 'web' })).to.throw(TypeError);
    expect(buildLine(APP_INSTRUCTION_LINE, { ...base, change: 'remove' })).to.equal(line('remove'));
    for (const change of APP_CHANGES.filter((c) => c !== 'remove')) {
      expect(instructionFields(line(change).replace(` change=${change}`, ` component=web change=${change}`))?.component).to.equal('web');
    }
  });

  it('a node report names its node by one spelling of the collateral outpoint', () => {
    const report = cases[8][2];
    for (const node of [
      `${'EF'.repeat(32)}:1`, `${'ef'.repeat(32)}:01`, `${'ef'.repeat(32)}:123456`, `${'ef'.repeat(31)}:1`,
      `${'ef'.repeat(32)}-1`, `${'ef'.repeat(32)}:`, '203.0.113.7:16127',
    ]) {
      expect(parseLine(report.replace(OUTPOINT, node)), node).to.equal(null);
      expect(() => buildLine(NODE_REPORT_LINE, { ...cases[8][1], node }), node).to.throw(TypeError);
    }
    expect(parseLine(report.replace(OUTPOINT, `${'ef'.repeat(32)}:65535`))?.fields).to.have.property('node', `${'ef'.repeat(32)}:65535`);
    expect(parseLine(report.replace(` digest=${EMPTY_CONTENT_DIGEST}`, ''))).to.equal(null);
  });

  it('buildLine refuses what parseLine would refuse', () => {
    expect(() => buildLine(GRANT_LINE, { ...cases[0][1], issued: '1' })).to.throw(TypeError);
    expect(() => buildLine(GRANT_LINE, { ...cases[0][1], extra: 1 })).to.throw(TypeError);
    expect(() => buildLine(DELEGATION_LINE, { ...cases[3][1], scope: 'files,view' })).to.throw(TypeError);
    expect(() => buildLine('flux-other', {})).to.throw(TypeError);
    expect(approvalRequest('GET', '/a?b=c')).to.equal('GET /a?b=c');
  });

  it('knows a line type only as one of its own, never as a name every object carries', () => {
    for (const text of ['constructor v1', 'constructor v1 network=mainnet']) expect(parseLine(text), text).to.equal(null);
    for (const type of ['constructor', 'toString', '__proto__']) {
      expect(() => buildLine(type, {}), type).to.throw(TypeError, `unknown line type ${type}`);
    }
  });

  it('names mainnet, testnet or labnet, and no other network', () => {
    for (const network of ['mainnet', 'testnet', 'labnet']) {
      const parsed = parseLine(cases[0][2].replace('network=mainnet', `network=${network}`));
      expect(parsed?.type === GRANT_LINE ? parsed.fields.network : undefined).to.equal(network);
    }
    expect(parseLine(cases[0][2].replace('network=mainnet', 'network=devnet'))).to.equal(null);
  });

  it('a nonce is exactly 16 bytes in unpadded base64url', () => {
    expect(isNonce(NONCE)).to.equal(true);
    expect(isNonce(`${NONCE}==`)).to.equal(false);
    expect(isNonce(NONCE.slice(0, 20))).to.equal(false);
    expect(isNonce(encodeBase64url(new Uint8Array(17)))).to.equal(false);
  });
});

describe('the session limits', () => {
  it('give a revocation more than twice the window to reach every node before an instruction it cancels', () => {
    expect(SESSION_LIMITS.revocationGrace).to.be.greaterThan(2 * SESSION_LIMITS.window);
  });
});

describe('session keys (RFC 7638 thumbprints)', () => {
  it('gives RFC 8037 A.3\'s thumbprint for its Ed25519 key', () => {
    const x = decoded('11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo');
    const jwk = canonicalJwk({ crv: 'Ed25519', x });
    expect(jwk).to.equal('{"crv":"Ed25519","kty":"OKP","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}');
    expect(jwkThumbprint(jwk)).to.equal(THUMB);
    const parsed = parseSessionKey(encodeSessionKey({ crv: 'Ed25519', x }));
    expect(parsed?.thumbprint).to.equal(THUMB);
    expect(parsed?.alg).to.equal('ed25519');
  });

  it('reads a P-256 key as its uncompressed point, and refuses a point off the curve', () => {
    const point = p256.getPublicKey(p256.utils.randomSecretKey(), false);
    const key = { crv: 'P-256', x: point.slice(1, 33), y: point.slice(33) };
    const parsed = parseSessionKey(encodeSessionKey(key));
    expect([...parsed?.publicKey ?? []]).to.deep.equal([...point]);
    expect(parsed?.alg).to.equal('ecdsa-p256-sha256');
    const off = { ...key, y: Uint8Array.from(key.y, (b, i) => (i === 31 ? b ^ 1 : b)) };
    expect(parseSessionKey(encodeSessionKey(off))).to.equal(null);
  });

  it('accepts only the canonical JWK text, so one key has one encoding', () => {
    const x = '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo';
    /** @param {string} s */
    const enc = (s) => encodeBase64url(new TextEncoder().encode(s));
    for (const text of [
      `{"kty":"OKP","crv":"Ed25519","x":"${x}"}`,
      `{"crv":"Ed25519", "kty":"OKP","x":"${x}"}`,
      `{"crv":"Ed25519","kty":"OKP","x":"${x}","kid":"a"}`,
      `{"crv":"X25519","kty":"OKP","x":"${x}"}`,
    ]) {
      expect(parseSessionKey(enc(text)), text).to.equal(null);
    }
  });
});

describe('Content-Digest (RFC 9530)', () => {
  it('gives RFC 9530 B.1\'s and B.2\'s values', () => {
    expect(contentDigest(new TextEncoder().encode('{"hello": "world"}\n'))).to.equal('sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:');
    expect(EMPTY_CONTENT_DIGEST).to.equal('sha-256=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=:');
  });

  it('a hash computed incrementally gives the same value as the content held whole', () => {
    const content = crypto.randomBytes(100_000);
    const hash = crypto.createHash('sha256');
    for (let i = 0; i < content.length; i += 7_919) hash.update(content.subarray(i, i + 7_919));
    expect(contentDigestFromHash(new Uint8Array(hash.digest()))).to.equal(contentDigest(new Uint8Array(content)));
  });

  it('reads only the one spelling it writes', () => {
    expect(parseContentDigest(EMPTY_CONTENT_DIGEST)).to.have.length(32);
    for (const bad of [
      'sha-256=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU:',
      'sha-512=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=:',
      `${EMPTY_CONTENT_DIGEST}, sha-512=:AA==:`,
      `${EMPTY_CONTENT_DIGEST};p`,
      ' sha-256=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=:',
      'sha-256=:AA==:',
    ]) {
      expect(parseContentDigest(bad), bad).to.equal(null);
    }
  });
});

describe('team approval targets (RFC 9162 Merkle trees)', () => {
  /** @param {...(number[] | Uint8Array)} parts */
  const H = (...parts) => new Uint8Array(crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest());
  /** @param {string} s */
  const leaf = (s) => H([0], Buffer.from(s));
  /**
   * @param {Uint8Array} l
   * @param {Uint8Array} r
   */
  const node = (l, r) => H([1], l, r);

  it('builds RFC 9162 §2.1.5\'s seven-leaf tree, and its proofs for d0, d3, d4 and d6', () => {
    const addresses = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6'];
    const [a, b, c, d, e, f, j] = addresses.map(leaf);
    assert(a && b && c && d && e && f && j);
    const g = node(a, b);
    const h = node(c, d);
    const i = node(e, f);
    const k = node(g, h);
    const l = node(i, j);
    const root = node(k, l);
    expect([...targetsRoot(addresses)]).to.deep.equal([...root]);
    const proofs = targetsProofs(addresses);
    /** @param {Uint8Array[] | undefined} list */
    const hex = (list) => list?.map((x) => Buffer.from(x).toString('hex'));
    expect(hex(proofs.get('d0')?.path)).to.deep.equal(hex([b, h, l]));
    expect(hex(proofs.get('d3')?.path)).to.deep.equal(hex([c, g, l]));
    expect(hex(proofs.get('d4')?.path)).to.deep.equal(hex([f, j, k]));
    expect(hex(proofs.get('d6')?.path)).to.deep.equal(hex([i, k]));
  });

  it('every address in sets of 1 to 70 verifies against the root, at its index only', () => {
    for (let n = 1; n <= 70; n += 1) {
      const addresses = Array.from({ length: n }, (_, x) => `10.0.${x >> 8}.${x & 255}:16127`);
      const root = targetsRoot(addresses);
      for (const [address, proof] of targetsProofs(addresses)) {
        expect(verifyTargetProof(address, proof, n, root), `${n} ${address}`).to.equal(true);
        if (n > 1) expect(verifyTargetProof(address, { ...proof, index: (proof.index + 1) % n }, n, root)).to.equal(false);
      }
    }
  });

  it('the root is of the set: order does not matter, membership does', () => {
    expect([...targetsRoot(['b:1', 'a:1', 'c:1'])]).to.deep.equal([...targetsRoot(['a:1', 'b:1', 'c:1'])]);
    expect([...targetsRoot(['a:1', 'b:1'])]).to.not.deep.equal([...targetsRoot(['a:1', 'c:1'])]);
    expect(() => targetsRoot(['a:1', 'a:1'])).to.throw(TypeError);
    expect(() => targetsRoot([])).to.throw(TypeError);
  });

  it('refuses an address not in the set, a tampered or truncated proof, an index past the set, or another root', () => {
    const addresses = Array.from({ length: 500 }, (_, x) => `10.1.${x >> 8}.${x & 255}:16127`);
    const root = targetsRoot(addresses);
    const proofs = targetsProofs(addresses);
    const address = addresses[123];
    assert.exists(address);
    const proof = proofs.get(address);
    expect(proof?.path).to.have.length(9);
    assert.exists(proof);
    expect(verifyTargetProof(address, proof, 500, root)).to.equal(true);
    expect(verifyTargetProof('10.9.9.9:16127', proof, 500, root)).to.equal(false);
    const tampered = proof.path.map((h, x) => (x === 4 ? Uint8Array.from(h, (byte, y) => (y === 0 ? byte ^ 1 : byte)) : h));
    expect(verifyTargetProof(address, { ...proof, path: tampered }, 500, root)).to.equal(false);
    expect(verifyTargetProof(address, { ...proof, path: proof.path.slice(0, 8) }, 500, root)).to.equal(false);
    expect(verifyTargetProof(address, { ...proof, path: [...proof.path, ...proof.path.slice(0, 1)] }, 500, root)).to.equal(false);
    expect(verifyTargetProof(address, { ...proof, index: 500 }, 500, root)).to.equal(false);
    expect(verifyTargetProof(address, proof, 500, targetsRoot(addresses.slice(1)))).to.equal(false);
  });

  it('a proof travels as "<index>:<base64url>" and reads back the same', () => {
    const proof = targetsProofs(['a:1', 'b:1', 'c:1']).get('c:1');
    assert.exists(proof);
    const text = encodeTargetProof(proof);
    expect(text.startsWith('2:')).to.equal(true);
    const back = parseTargetProof(text);
    expect(back?.index).to.equal(2);
    expect(back?.path.map((h) => [...h])).to.deep.equal(proof.path.map((h) => [...h]));
    for (const bad of ['02:AA', '-1:', '1:AAA', '1:AA==', `1:${encodeBase64url(new Uint8Array(33))}`]) {
      expect(parseTargetProof(bad), bad).to.equal(null);
    }
  });
});

describe('the FluxGrant Authorization value (RFC 9110 auth-params)', () => {
  const grant = `flux-session-grant v1 network=mainnet fluxid=${OWNER} key=${THUMB} issued=1 expires=2`;
  const approval = `flux-team-approval v1 network=mainnet fluxid=${OWNER} key=${THUMB} id=${NONCE} request="GET /a" targets=1 root=${'00'.repeat(32)} issued=1 expires=2`;

  it('writes the parameters in their order as quoted strings, and reads them back', () => {
    const value = buildAuthorization({ key: 'k', sig: 'H+/s=', grant, approval, 'approval-sig': '0xab', proof: '0:' });
    expect(value).to.equal(`FluxGrant grant="${grant}", sig="H+/s=", key="k", approval="${approval.replace(/"/g, '\\"')}", approval-sig="0xab", proof="0:"`);
    expect(parseAuthorization(value)).to.deep.equal({ grant, sig: 'H+/s=', key: 'k', approval, 'approval-sig': '0xab', proof: '0:' });
  });

  it('reads the scheme and names case-insensitively, tokens as values, and ignores unknown parameters', () => {
    expect(parseAuthorization(`fluxgrant GRANT="${grant}" ,\tSig=abc, key=k, future=1`)).to.deep.equal({ grant, sig: 'abc', key: 'k' });
  });

  it('refuses another scheme, a repeated parameter, a missing grant, sig or key, or a malformed value', () => {
    for (const bad of [
      `Bearer grant="${grant}", sig="a", key="k"`,
      `FluxGrant grant="${grant}", sig="a", key="k", sig="b"`,
      'FluxGrant sig="a", key="k"',
      `FluxGrant grant="${grant}", sig="a"`,
      `FluxGrant grant="${grant}, sig="a", key="k"`,
      `FluxGrant grant="${grant}" sig="a", key="k"`,
      `FluxGrant grant="${grant}", sig="a", key="k",`,
      'FluxGrant',
      `FluxGrant grant="é", sig="a", key="k"`,
    ]) {
      expect(parseAuthorization(bad), bad).to.equal(null);
    }
    // @ts-expect-error a caller in plain JavaScript can leave out the key
    expect(() => buildAuthorization({ grant, sig: 'a' })).to.throw(TypeError);
    // @ts-expect-error a caller in plain JavaScript can add an unknown parameter
    expect(() => buildAuthorization({ grant, sig: 'a', key: 'k', other: 'x' })).to.throw(TypeError);
  });
});

describe('the session request signature (RFC 9421 profile)', () => {
  const secret = decoded('n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU');
  const params = { created: 1764316800, nonce: NONCE, keyid: THUMB, alg: 'ed25519' };
  const request = {
    method: 'POST',
    target: '/apps/appexec?x=1',
    headers: { 'flux-target': '1.2.3.4:16127', 'content-digest': EMPTY_CONTENT_DIGEST },
  };

  it('covers the method, path, query, target and content digest, with created, nonce, keyid and alg', () => {
    expect(requestSignatureBase(request, params)).to.equal([
      '"@method": POST',
      '"@path": /apps/appexec',
      '"@query": ?x=1',
      '"flux-target": 1.2.3.4:16127',
      `"content-digest": ${EMPTY_CONTENT_DIGEST}`,
      `"@signature-params": ("@method" "@path" "@query" "flux-target" "content-digest");created=1764316800;nonce="${NONCE}";keyid="${THUMB}";alg="ed25519"`,
    ].join('\n'));
  });

  it('reads back the fields it writes, and refuses any other label, components, parameters or spelling', () => {
    const signature = ed25519.sign(new TextEncoder().encode(requestSignatureBase(request, params)), secret);
    const fields = requestSignatureFields(params, signature);
    const parsed = parseRequestSignature(fields.signatureInput, fields.signature);
    expect(parsed?.params).to.deep.equal(params);
    expect([...parsed?.signature ?? []]).to.deep.equal([...signature]);
    const input = fields.signatureInput;
    for (const bad of [
      input.replace('flux=', 'sig1='),
      input.replace(' "content-digest"', ''),
      input.replace('"@query" "flux-target"', '"flux-target" "@query"'),
      input.replace(';alg="ed25519"', ''),
      input.replace(';alg="ed25519"', ';alg="ed25519";expires=1'),
      input.replace(`;nonce="${NONCE}";keyid="${THUMB}"`, `;keyid="${THUMB}";nonce="${NONCE}"`),
      input.replace('alg="ed25519"', 'alg="rsa-pss-sha512"'),
      input.replace('created=1764316800', 'created="1764316800"'),
      `${input}, other=()`,
      input.replace('flux=(', 'flux=( '),
    ]) {
      expect(parseRequestSignature(bad, fields.signature), bad).to.equal(null);
    }
    expect(parseRequestSignature(input, fields.signature.replace(/:$/, '').replace(/=+$/, '') + ':')).to.equal(null);
    expect(parseRequestSignature(input, `flux=:${Buffer.alloc(63).toString('base64')}:`)).to.equal(null);
  });

  it('a signed URL covers its path and query without the credential, and names its target', () => {
    const target = '/apps/downloadfile/myapp/web/a%20b.txt?flux-target=1.2.3.4%3A16127';
    const base = requestSignatureBase({ method: 'GET', target }, params, 'url');
    expect(base.split('\n')).to.deep.equal([
      '"@method": GET',
      '"@path": /apps/downloadfile/myapp/web/a%20b.txt',
      '"@query": ?flux-target=1.2.3.4%3A16127',
      '"@query-param";name="flux-target": 1.2.3.4%3A16127',
      `"@signature-params": ("@method" "@path" "@query" "@query-param";name="flux-target");created=1764316800;nonce="${NONCE}";keyid="${THUMB}";alg="ed25519"`,
    ]);
    const signature = ed25519.sign(new TextEncoder().encode(base), secret);
    const fields = requestSignatureFields(params, signature, 'url');
    const credential = { grant: 'flux-session-grant v1 a=b', sig: 'H+/s=', key: 'eyJ', ...fields };
    const url = signedUrl(target, credential);
    const split = splitSignedUrl(url);
    expect(split?.target).to.equal(target);
    expect(split?.credential).to.deep.equal(credential);
    assert.exists(split);
    expect(parseRequestSignature(split.credential.signatureInput, split.credential.signature, 'url')?.params).to.deep.equal(params);
    expect(splitSignedUrl(`${url}&flux-sig=x`)).to.equal(null);
    expect(splitSignedUrl(url.replace(/&flux-key=[^&]*/, ''))).to.equal(null);
    expect(splitSignedUrl(target)).to.equal(null);
  });
});

describe('vectors/sessionGrants.json: the formats every implementation reproduces', () => {
  const VECTORS = JSON.parse(fs.readFileSync(new URL('../vectors/sessionGrants.json', import.meta.url), 'utf8'));
  const keys = VECTORS.keys.session;
  /** @param {string} keyid */
  const signerOf = (keyid) => Object.values(keys).find((k) => k.keyid === keyid);

  for (const v of VECTORS.accept) {
    it(`${v.name}: the signature base, and for Ed25519 the exact signature`, () => {
      const h = v.request.headers;
      let base;
      let parsed;
      if (v.form === 'header') {
        parsed = parseRequestSignature(h['signature-input'], h.signature);
        assert.exists(parsed);
        base = requestSignatureBase({ method: v.request.method, target: v.request.target, headers: { 'flux-target': h['flux-target'], 'content-digest': h['content-digest'] } }, parsed.params);
        expect(parseLine(parseAuthorization(h.authorization)?.grant)).to.not.equal(null);
      } else {
        const split = splitSignedUrl(v.request.target);
        assert.exists(split);
        parsed = parseRequestSignature(split.credential.signatureInput, split.credential.signature, 'url');
        assert.exists(parsed);
        base = requestSignatureBase({ method: v.request.method, target: split.target }, parsed.params, 'url');
      }
      if (v.signatureBase) expect(base).to.equal(v.signatureBase);
      const key = signerOf(parsed.params.keyid);
      if (key.alg === 'ed25519') {
        const signature = ed25519.sign(new TextEncoder().encode(base), Buffer.from(key.secretKey, 'hex'));
        expect(Buffer.from(signature).equals(Buffer.from(parsed.signature))).to.equal(true);
      } else {
        const publicKey = parseSessionKey(key.key)?.publicKey;
        assert.exists(publicKey);
        expect(p256.verify(parsed.signature, new TextEncoder().encode(base), publicKey, { prehash: true, lowS: true })).to.equal(true);
      }
      if (v.request.body) expect(v.request.headers['content-digest']).to.equal(contentDigest(Buffer.from(v.request.body, 'hex')));
    });
  }

  it('every session key in the file is the canonical JWK its thumbprint names', () => {
    for (const key of Object.values(keys)) expect(parseSessionKey(key.key)?.thumbprint).to.equal(key.keyid);
  });

  it('every revocation and socket line parses to its type', () => {
    for (const r of VECTORS.revocations) expect(parseLine(r.line)?.type).to.match(/revoke$/);
    for (const s of VECTORS.sockets) expect(parseLine(s.auth.connect)?.type).to.equal(SOCKET_LINE);
  });

  it('every app instruction line parses to its type, but the one malformed on purpose', () => {
    for (const v of VECTORS.instructions) {
      const parsed = parseLine(v.instruction.line, APP_INSTRUCTION_LINE);
      if (v.expect.reason === 'malformed') expect(parsed, v.name).to.equal(null);
      else expect(parsed?.type, v.name).to.equal(APP_INSTRUCTION_LINE);
    }
  });
});

describe('the session value guards', () => {
  /** @type {[(value: unknown) => boolean, readonly string[]][]} */
  const guards = [[isSessionNetwork, NETWORKS], [isDelegationScope, DELEGATION_SCOPES], [isAppChange, APP_CHANGES]];
  for (const [guard, values] of guards) {
    it(`${guard.name} accepts each listed value and nothing else`, () => {
      for (const value of values) expect(guard(value), value).to.equal(true);
      const [first] = values;
      assert.exists(first);
      for (const value of [first.toUpperCase(), `${first} `, '', 'toString', 5, null, undefined, [first]]) {
        expect(guard(value), String(value)).to.equal(false);
      }
    });
  }
});

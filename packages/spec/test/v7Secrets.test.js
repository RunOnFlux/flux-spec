import { expect } from 'chai';
import {
  normalizePgpSecret, pgpPayloadFingerprint, v7SecretsRefusal, v7RepoauthRefusal,
} from '../src/v7Secrets.js';
import { CODES } from '../src/errorCodes.js';

// Two real PGP messages sealing the same text: each encryption's data is its own.
const PGP = '-----BEGIN PGP MESSAGE-----\n\nwy4ECQMIjtW7ugwXyvXgqph3lnHu/039dNOvYD4uwBHgLj9capLE/085rfkD\nbhl20kIB0ljQWwB7yOKYhTLZsnNTb/dpyHnwsWpR7TJQYDWoAUPSga4kWgIN\nbj0Sgai7T64wIPh1JxULO71q+OvyS90DYBs=\n=Bj84\n-----END PGP MESSAGE-----\n';
const OTHER = '-----BEGIN PGP MESSAGE-----\n\nwy4ECQMIwB2pcyBqXdngmX2uEtv9CudpsyKpElwxcJlN5IMqDj1fnHbxLYQe\noucF0kIB6zUDAVwvz5YC4trBWQYrrECLdl0wYEF48zXfyCesxjh0Q5svHON6\n8z9OP7tdfIWAb7XP34ox1z8CevQSIhIVcgg=\n=Trsw\n-----END PGP MESSAGE-----\n';
// PGP as an app spec carries it once a copier has rewritten its armor: escaped
// newlines and stray spaces, a header line, no checksum line. Each decrypts the same.
const PGP_SPACED = PGP.replace(/\n/g, '\\n ');
const PGP_WITH_HEADER = PGP.replace('-----BEGIN PGP MESSAGE-----\n', '-----BEGIN PGP MESSAGE-----\nComment: copied\n');
const PGP_WITHOUT_CHECKSUM = PGP.split('\n').filter((line) => !/^=[A-Za-z0-9+/]{4}$/.test(line)).join('\n');
const alice = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
const bob = '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH';

describe('normalizePgpSecret', () => {
  it('reads one spelling of a PGP message, whatever its whitespace and escaped newlines', () => {
    expect(normalizePgpSecret(PGP_SPACED)).to.equal(normalizePgpSecret(PGP));
    expect(normalizePgpSecret(OTHER)).to.not.equal(normalizePgpSecret(PGP));
    expect(normalizePgpSecret('')).to.equal('');
    expect(normalizePgpSecret(undefined)).to.equal('');
  });
});

describe('v7SecretsRefusal', () => {
  const update = (overrides = {}) => ({ secrets: PGP, appName: 'myapp', owner: alice, componentName: 'db', isRegistration: false, ...overrides });
  const registration = (overrides = {}) => update({ isRegistration: true, ...overrides });

  it('stands with no secrets to judge', () => {
    expect(v7SecretsRefusal(update({ secrets: '' }), { live: [{ appName: 'x', owner: bob, secrets: '' }], earlier: [] })).to.equal(null);
  });

  it('an update keeps the secrets its own app carries now, whoever it names as owner, and whatever the app\'s own history says', () => {
    const uses = {
      live: [{ appName: 'myapp', owner: alice, secrets: PGP_SPACED }],
      earlier: [{ owner: alice, secrets: PGP }],
    };
    expect(v7SecretsRefusal(update({ owner: bob }), uses)).to.equal(null);
    expect(v7SecretsRefusal(update(), uses)).to.equal(null);
  });

  it('an update is refused secrets another live app carries', () => {
    const r = v7SecretsRefusal(update(), { live: [{ appName: 'other', owner: alice, secrets: PGP }], earlier: [] });
    expect(r?.code).to.equal(CODES.DUPLICATE_VALUE);
    expect(r?.meta).to.deep.equal({ reason: 'live', appName: 'other' });
  });

  it('an update is refused secrets used before under another owner, and keeps ones used before by its own owner', () => {
    const r = v7SecretsRefusal(update(), { live: [], earlier: [{ owner: bob, secrets: PGP_SPACED }] });
    expect(r?.code).to.equal(CODES.DUPLICATE_VALUE);
    expect(r?.meta).to.deep.equal({ reason: 'earlier-owner', owner: bob });
    expect(v7SecretsRefusal(update(), { live: [], earlier: [{ owner: alice, secrets: PGP }] })).to.equal(null);
    expect(v7SecretsRefusal(update(), { live: [], earlier: [{ owner: bob, secrets: OTHER }] })).to.equal(null);
  });

  it('a registration is refused secrets any live app carries, its own name included, and ones another owner used before', () => {
    expect(v7SecretsRefusal(registration(), { live: [{ appName: 'myapp', owner: alice, secrets: PGP }], earlier: [] })?.meta).to.deep.equal({ reason: 'live', appName: 'myapp' });
    expect(v7SecretsRefusal(registration(), { live: [{ appName: 'other', owner: bob, secrets: PGP }], earlier: [] })?.meta).to.deep.equal({ reason: 'live', appName: 'other' });
    expect(v7SecretsRefusal(registration(), { live: [], earlier: [{ owner: bob, secrets: PGP }] })?.meta).to.deep.equal({ reason: 'earlier-owner', owner: bob });
    expect(v7SecretsRefusal(registration(), { live: [], earlier: [{ owner: alice, secrets: PGP }] })).to.equal(null);
    expect(v7SecretsRefusal(registration(), { live: [], earlier: [] })).to.equal(null);
  });

  it('names the component in the message', () => {
    const r = v7SecretsRefusal(update({ componentName: 'cache' }), { live: [{ appName: 'other', owner: bob, secrets: PGP }], earlier: [] });
    expect(r?.message).to.match(/'cache'/);
  });
});

describe('pgpPayloadFingerprint', () => {
  it('identifies a PGP message by its encrypted data, however its armor is written', () => {
    const fingerprint = pgpPayloadFingerprint(PGP);
    expect(fingerprint).to.match(/^pgp:[0-9a-f]{64}$/);
    [PGP_SPACED, PGP_WITH_HEADER, PGP_WITHOUT_CHECKSUM].forEach((copy) => {
      expect(pgpPayloadFingerprint(copy), copy).to.equal(fingerprint);
    });
  });

  it('tells two encryptions of the same text apart', () => {
    expect(pgpPayloadFingerprint(OTHER)).to.not.equal(pgpPayloadFingerprint(PGP));
  });

  it('identifies a value that is not a PGP message by its spelling', () => {
    expect(pgpPayloadFingerprint('plain text secret')).to.equal(`text:${normalizePgpSecret('plain text secret')}`);
    expect(pgpPayloadFingerprint('-----BEGIN PGP MESSAGE-----\n\nnot base64 of a packet\n-----END PGP MESSAGE-----')).to.match(/^text:/);
    expect(pgpPayloadFingerprint('')).to.equal('');
    expect(pgpPayloadFingerprint(undefined)).to.equal('');
  });
});

describe('a copied PGP message with its armor rewritten', () => {
  /** @type {[string, string][]} */
  const rewrites = [['a header line', PGP_WITH_HEADER], ['no checksum line', PGP_WITHOUT_CHECKSUM]];
  rewrites.forEach(([how, copy]) => {
    it(`is refused as the same secrets with ${how}`, () => {
      expect(normalizePgpSecret(copy), 'its spelling differs').to.not.equal(normalizePgpSecret(PGP));
      const r = v7SecretsRefusal(
        { secrets: copy, appName: 'mine', owner: bob, componentName: 'db', isRegistration: true },
        { live: [{ appName: 'theirs', owner: alice, secrets: PGP }], earlier: [] },
      );
      expect(r?.meta).to.deep.equal({ reason: 'live', appName: 'theirs' });
    });
  });
});

describe('a use carrying its fingerprint', () => {
  const update = { secrets: PGP, appName: 'myapp', owner: alice, componentName: 'db', isRegistration: false };

  it('is judged by that fingerprint, its value never fingerprinted again', () => {
    let reads = 0;
    /** @param {string} owner @param {string} value */
    const sealed = (owner, value, appName = 'other') => ({
      owner, appName, fingerprint: pgpPayloadFingerprint(value), get secrets() { reads += 1; return value; }, get repoauth() { reads += 1; return value; },
    });
    expect(v7SecretsRefusal(update, { live: [], earlier: [sealed(bob, OTHER)] })).to.equal(null);
    expect(v7SecretsRefusal(update, { live: [], earlier: [sealed(bob, PGP_SPACED)] })?.meta).to.deep.equal({ reason: 'earlier-owner', owner: bob });
    expect(v7SecretsRefusal(update, { live: [sealed(bob, PGP)], earlier: [] })?.meta).to.deep.equal({ reason: 'live', appName: 'other' });
    expect(v7RepoauthRefusal({ ...update, repoauth: PGP }, { live: [], earlier: [sealed(bob, PGP)] })?.meta)
      .to.deep.equal({ reason: 'earlier-owner', owner: bob });
    expect(reads).to.equal(0);
  });
});

describe('a submission carrying its fingerprint', () => {
  it('is judged by that fingerprint, its value never fingerprinted', () => {
    let reads = 0;
    /** @param {string} value @param {string} owner */
    const submitted = (value, owner = alice) => ({
      appName: 'myapp', owner, componentName: 'db', isRegistration: false, fingerprint: pgpPayloadFingerprint(value),
      get secrets() { reads += 1; return value; },
      get repoauth() { reads += 1; return value; },
    });
    const earlier = (/** @type {string} */ value) => ({
      owner: bob, fingerprint: pgpPayloadFingerprint(value), get secrets() { reads += 1; return value; }, get repoauth() { reads += 1; return value; },
    });
    expect(v7SecretsRefusal(submitted(PGP), { live: [], earlier: [earlier(OTHER)] })).to.equal(null);
    expect(v7SecretsRefusal(submitted(PGP), { live: [], earlier: [earlier(PGP_SPACED)] })?.meta)
      .to.deep.equal({ reason: 'earlier-owner', owner: bob });
    expect(v7RepoauthRefusal(submitted(PGP), { live: [], earlier: [earlier(PGP)] })?.meta)
      .to.deep.equal({ reason: 'earlier-owner', owner: bob });
    expect(v7SecretsRefusal(submitted(PGP, bob), { live: [], earlier: [earlier(PGP)] })).to.equal(null);
    expect(reads).to.equal(0);
  });
});

describe('v7RepoauthRefusal', () => {
  const submission = (overrides = {}) => ({ repoauth: PGP, appName: 'myapp', owner: alice, componentName: 'web', isRegistration: true, ...overrides });

  it('refuses repository credentials another owner\'s live app carries, or another owner used before', () => {
    expect(v7RepoauthRefusal(submission(), { live: [{ appName: 'other', owner: bob, repoauth: PGP_WITH_HEADER }], earlier: [] })?.meta).to.deep.equal({ reason: 'live', appName: 'other' });
    expect(v7RepoauthRefusal(submission({ isRegistration: false }), { live: [{ appName: 'other', owner: bob, repoauth: PGP }], earlier: [] })?.meta).to.deep.equal({ reason: 'live', appName: 'other' });
    expect(v7RepoauthRefusal(submission(), { live: [], earlier: [{ owner: bob, repoauth: PGP }] })?.meta).to.deep.equal({ reason: 'earlier-owner', owner: bob });
  });

  it('lets the owner\'s apps share their repository credentials', () => {
    expect(v7RepoauthRefusal(submission(), { live: [{ appName: 'other', owner: alice, repoauth: PGP }], earlier: [{ owner: alice, repoauth: PGP }] })).to.equal(null);
    expect(v7RepoauthRefusal(submission({ isRegistration: false }), { live: [{ appName: 'other', owner: alice, repoauth: PGP }], earlier: [] })).to.equal(null);
  });

  it('lets an update keep what its own app carries, whoever it names as owner', () => {
    expect(v7RepoauthRefusal(submission({ isRegistration: false, owner: bob }), { live: [{ appName: 'myapp', owner: alice, repoauth: PGP }], earlier: [{ owner: alice, repoauth: PGP }] })).to.equal(null);
  });

  it('stands with other credentials, or none', () => {
    expect(v7RepoauthRefusal(submission(), { live: [{ appName: 'other', owner: bob, repoauth: OTHER }], earlier: [{ owner: bob, repoauth: OTHER }] })).to.equal(null);
    expect(v7RepoauthRefusal(submission({ repoauth: '' }), { live: [{ appName: 'other', owner: bob, repoauth: '' }], earlier: [] })).to.equal(null);
  });

  it('names the field in the message', () => {
    expect(v7RepoauthRefusal(submission(), { live: [{ appName: 'other', owner: bob, repoauth: PGP }], earlier: [] })?.message).to.match(/'web' repoauth/);
  });
});

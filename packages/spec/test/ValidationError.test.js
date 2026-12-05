import { assert, expect } from 'chai';
import { ValidationError, renderPath } from '../src/ValidationError.js';
import { CanonicalInvariantError } from '../src/CanonicalInvariantError.js';
import { CODES, PHRASES, KEYWORD_CODES } from '../src/errorCodes.js';

const entry = (over = {}) => ({ path: ['cpu'], code: CODES.WRONG_TYPE, message: 'Must be number', ...over });

describe('ValidationError', () => {
  describe('renderPath', () => {
    it('renders an empty path as the empty string', () => {
      expect(renderPath([])).to.equal('');
    });

    it('renders a bare identifier without a leading separator', () => {
      expect(renderPath(['owner'])).to.equal('owner');
    });

    it('joins nested identifiers with dots', () => {
      expect(renderPath(['components', 'web', 'cpu'])).to.equal('components.web.cpu');
    });

    it('renders a numeric segment as an index', () => {
      expect(renderPath(['compose', 0, 'name'])).to.equal('compose[0].name');
    });

    // The reason path is an array at all. A mount is keyed by a filesystem
    // path, so the segment contains dots AND slashes; a dotted string cannot
    // carry it, and ajv's pointer escaping must not leak through as
    // `~1etc~1nginx~1nginx.conf`.
    it('bracket-quotes a segment containing dots and slashes, so it round-trips', () => {
      expect(renderPath(['mounts', '/etc/nginx/nginx.conf', 'source']))
        .to.equal('mounts["/etc/nginx/nginx.conf"].source');
    });

    it('escapes a quote inside a segment rather than closing the bracket early', () => {
      expect(renderPath(['labels', 'a"b'])).to.equal('labels["a\\"b"]');
    });
  });

  describe('the entry contract', () => {
    it('materialises field from path', () => {
      const err = new ValidationError([entry({ path: ['components', 'web', 'cpu'] })]);
      expect(err.errors[0]?.field).to.equal('components.web.cpu');
    });

    // One writer for the rendered form, so it cannot disagree with the segments.
    it('overwrites a field a caller supplied rather than trusting it', () => {
      const err = new ValidationError([entry({ path: ['cpu'], field: 'nonsense' })]);
      expect(err.errors[0]?.field).to.equal('cpu');
    });

    it('refuses an entry with no code', () => {
      // @ts-expect-error a caller in plain JavaScript can leave out the code
      expect(() => new ValidationError([{ path: ['cpu'], message: 'x' }]))
        .to.throw(/needs a code/);
    });

    it('refuses a code that is not in the vocabulary', () => {
      expect(() => new ValidationError([entry({ code: 'INVENTED_ON_THE_SPOT' })]))
        .to.throw(/unknown code/);
    });

    it('refuses a name every object carries as a code', () => {
      for (const code of ['constructor', 'toString', '__proto__']) {
        expect(() => new ValidationError([entry({ code })]), code).to.throw(/unknown code/);
      }
    });

    it('refuses a path that is not an array — including a dotted string', () => {
      expect(() => new ValidationError([entry({ path: 'components.web.cpu' })]))
        .to.throw(/needs a path array/);
    });

    it('still refuses an empty or non-array errors list', () => {
      expect(() => new ValidationError([])).to.throw(/non-empty errors array/);
      // @ts-expect-error a caller in plain JavaScript can pass no errors list
      expect(() => new ValidationError(undefined)).to.throw(/non-empty errors array/);
    });

    it('keeps meta and value on the entry', () => {
      const err = new ValidationError([entry({ meta: { expected: 'number' }, value: 'x' })]);
      expect(err.errors[0]?.meta).to.deep.equal({ expected: 'number' });
      expect(err.errors[0]?.value).to.equal('x');
    });
  });

  describe('message composition', () => {
    it('names the field, not just the rule that failed', () => {
      const err = new ValidationError([entry({ path: ['imageSpec', 'repotag'], code: CODES.MISSING_FIELD, message: 'Required' })]);
      expect(err.message).to.equal('imageSpec.repotag: Required');
    });

    it('gives a lone entry no heading — it is its own description', () => {
      const err = new ValidationError([entry({ path: ['owner'], code: CODES.MISSING_FIELD, message: 'Required' })]);
      expect(err.message).to.equal('owner: Required');
    });

    it('leads with the shared cause when several entries have one code', () => {
      const err = new ValidationError([
        entry({ path: ['cpu'], code: CODES.RESOURCE_SUMMARY_MISMATCH, message: 'declared 0.1, actual 0.5' }),
        entry({ path: ['memoryMb'], code: CODES.RESOURCE_SUMMARY_MISMATCH, message: 'declared 1, actual 10' }),
      ]);
      expect(err.message).to.equal(
        `${PHRASES['RESOURCE_SUMMARY_MISMATCH']} — cpu: declared 0.1, actual 0.5; memoryMb: declared 1, actual 10`,
      );
    });

    it('renders flat when codes differ — there is no single cause to name', () => {
      const err = new ValidationError([
        entry({ path: ['owner'], code: CODES.MISSING_FIELD, message: 'Required' }),
        entry({ path: ['cpu'], code: CODES.WRONG_TYPE, message: 'Must be number' }),
      ]);
      expect(err.message).to.equal('owner: Required; cpu: Must be number');
    });

    it('omits the prefix for a whole-document failure', () => {
      const err = new ValidationError([
        entry({ path: [], code: CODES.DOCUMENT_TOO_LARGE, message: 'exceeds maximum size' }),
        entry({ path: ['cpu'], code: CODES.WRONG_TYPE, message: 'Must be number' }),
      ]);
      expect(err.message).to.equal('exceeds maximum size; cpu: Must be number');
    });

    it('summarises the tail rather than growing without bound', () => {
      const errors = Array.from({ length: 8 }, (_, i) => entry({
        path: [`f${i}`], code: i % 2 ? CODES.MISSING_FIELD : CODES.WRONG_TYPE, message: 'bad',
      }));
      expect(new ValidationError(errors).message)
        .to.equal('f0: bad; f1: bad; f2: bad; f3: bad; f4: bad (+3 more)');
    });

    it('adds no summary when the count is exactly the limit', () => {
      const errors = Array.from({ length: 5 }, (_, i) => entry({
        path: [`f${i}`], code: i % 2 ? CODES.MISSING_FIELD : CODES.WRONG_TYPE, message: 'bad',
      }));
      expect(new ValidationError(errors).message)
        .to.equal('f0: bad; f1: bad; f2: bad; f3: bad; f4: bad');
    });

    it('falls back when an entry carries no message', () => {
      expect(new ValidationError([entry({ path: ['cpu'], message: undefined })]).message)
        .to.equal('cpu: Validation failed');
    });
  });

  describe('the error itself', () => {
    it('is an Error named ValidationError, so instanceof and .name both hold', () => {
      const err = new ValidationError([entry()]);
      assert.instanceOf(err, Error);
      assert.instanceOf(err, ValidationError);
      expect(err.name).to.equal('ValidationError');
    });

    it('keeps every entry, including ones the message summarised', () => {
      const errors = Array.from({ length: 8 }, (_, i) => entry({ path: [`f${i}`] }));
      expect(new ValidationError(errors).errors).to.have.lengthOf(8);
    });
  });

  describe('the vocabulary', () => {
    // A code with no phrase cannot be rendered as a heading, and the
    // constructor rejects it — so the two tables must not drift apart.
    it('gives every code a phrase', () => {
      for (const code of Object.keys(CODES)) {
        expect(PHRASES[code], `no phrase for ${code}`).to.be.a('string').and.not.empty;
      }
    });

    it('maps every ajv keyword to a code that exists', () => {
      for (const [keyword, code] of Object.entries(KEYWORD_CODES)) {
        expect(PHRASES[code], `${keyword} maps to unknown code ${code}`).to.be.a('string');
      }
    });

    it('names each code as its own key, so a typo is caught at the reference', () => {
      for (const [key, value] of Object.entries(CODES)) expect(value).to.equal(key);
    });
  });
});

describe('recognising the class across duplicate package copies', () => {
  // Two copies of this package in a consumer's tree means two class objects, so
  // `instanceof` fails on a genuine error thrown by the other copy — and the
  // consumer takes the "we are broken" branch for what is really a rejection.
  // A second copy is simulated here by a structurally identical class, which is
  // exactly what the duplicate would look like from the outside.
  class ValidationErrorFromAnotherCopy extends Error {
    /** @param {unknown[]} errors */
    constructor(errors) {
      super('imagine a composed message');
      this.name = 'ValidationError';
      this.errors = errors;
    }
  }

  const real = () => new ValidationError([entry()]);
  const duplicate = () => new ValidationErrorFromAnotherCopy([{ path: ['cpu'], code: CODES.WRONG_TYPE, message: 'x' }]);

  it('recognises its own instance', () => {
    expect(ValidationError.isValidationError(real())).to.be.true;
  });

  it('recognises one from a duplicate copy, which instanceof cannot', () => {
    const other = duplicate();
    expect(other instanceof ValidationError, 'instanceof is the thing being worked around').to.be.false;
    expect(ValidationError.isValidationError(other)).to.be.true;
  });

  it('rejects an unrelated Error', () => {
    expect(ValidationError.isValidationError(new Error('boom'))).to.be.false;
  });

  // The name alone is forgeable by accident — an unrelated error whose name
  // happens to match must not be read as a rejection, so the entries count too.
  it('rejects a look-alike carrying the name but no entries', () => {
    const impostor = Object.assign(new Error('x'), { name: 'ValidationError' });
    expect(ValidationError.isValidationError(impostor)).to.be.false;
  });

  it('rejects a non-error entirely', () => {
    for (const v of [null, undefined, 'ValidationError', { name: 'ValidationError', errors: [] }]) {
      expect(ValidationError.isValidationError(v), JSON.stringify(v)).to.be.false;
    }
  });

  it('does not confuse the two error classes', () => {
    expect(CanonicalInvariantError.isCanonicalInvariantError(real())).to.be.false;
    const canonical = new CanonicalInvariantError([entry()]);
    expect(ValidationError.isValidationError(canonical)).to.be.false;
  });
});

describe('an error built from an entry that cannot be read', () => {
  for (const ErrorClass of [ValidationError, CanonicalInvariantError]) {
    it(`${ErrorClass.name} is refused with an Error naming it, whatever the entry throws`, () => {
      for (const thrown of [null, 'text', 5, { secret: 'x' }]) {
        const unreadable = { get path() { throw thrown; } };
        // @ts-expect-error a caller in plain JavaScript can pass an entry whose path cannot be read
        expect(() => new ErrorClass([unreadable])).to.throw(Error, `${ErrorClass.name}: an entry could not be read`);
      }
      const broken = { get path() { throw new Error('getter failed'); } };
      // @ts-expect-error a caller in plain JavaScript can pass an entry whose path cannot be read
      expect(() => new ErrorClass([broken])).to.throw(Error, `${ErrorClass.name}: getter failed`);
    });
  }
});

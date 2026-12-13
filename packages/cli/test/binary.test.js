import { expect } from 'chai';
import { createRequire } from 'module';
import { spawnCli } from './helpers/runCli.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');

// The installed binary: the process around the program every other test runs
// in-process. What only a process shows is checked here, once.
describe('the flux-spec binary', () => {
  it('exits 0 and writes its answer to stdout, reading stdin when given no file', () => {
    const { status, stdout, stderr } = spawnCli(['spec', 'validate', '--json'], { input: JSON.stringify(v9.minimal) });
    expect(status, stderr).to.equal(0);
    expect(JSON.parse(stdout).valid).to.equal(true);
    expect(stderr).to.equal('');
  });

  it('exits with the failure\'s status, and says why on stderr only', () => {
    const { status, stdout, stderr } = spawnCli(['spec', 'validate'], { input: 'not json' });
    expect(status).to.equal(1);
    expect(stdout).to.equal('');
    expect(stderr).to.contain('input is not valid JSON');
    expect(stderr, 'a failure the operator can act on carries no stack').to.not.match(/\n\s+at /);
  });

  it('exits 1 on an option it does not know, with the help on stderr', () => {
    const { status, stdout, stderr } = spawnCli(['spec', 'validate', '--no-such-option']);
    expect(status).to.equal(1);
    expect(stdout).to.equal('');
    expect(stderr).to.contain("unknown option '--no-such-option'");
  });
});

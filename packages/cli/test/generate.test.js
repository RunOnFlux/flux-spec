import { expect } from 'chai';
import { runCli } from './helpers/runCli.js';

const PROFILES = ['minimal', 'typical', 'full'];
const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';

// `generate` exists to hand someone a starting spec. A profile that emits something the
// network would reject is worse than no profile at all — it looks authoritative and
// fails later, at submission, with an error about a spec they did not write.
describe('generate produces specs the platform accepts', () => {
  for (const profile of PROFILES) {
    it(`--profile ${profile} emits a spec that validate accepts`, async () => {
      const generated = await runCli(['spec', 'generate', '--owner', OWNER, '--profile', profile]);
      expect(generated.status, generated.stderr).to.equal(0);

      const validated = await runCli(['spec', 'validate'], { input: generated.stdout });
      expect(validated.status, `validate rejected the generated ${profile} spec:\n${validated.stdout}`)
        .to.equal(0);
      expect(validated.stdout).to.match(/valid/);
    });

    // --canonical is the only path that constructs the spec, so it is where an invalid
    // profile surfaces.
    it(`--profile ${profile} --canonical exits cleanly`, async () => {
      const { status, stderr } = await runCli(['spec', 'generate', '--owner', OWNER, '--profile', profile, '--canonical']);
      expect(status, stderr).to.equal(0);
      expect(stderr).to.not.match(/ValidationError|TypeError|at Object\./);
    });
  }

  // Depending on an active-standby component is how an owner says "place me with the
  // active database". The full profile demonstrates it, and it must keep validating.
  it('the full profile demonstrates co-location with an active-standby component', async () => {
    const { stdout } = await runCli(['spec', 'generate', '--owner', OWNER, '--profile', 'full']);
    const spec = JSON.parse(stdout);

    const activeStandby = Object.entries(spec.components)
      .filter(([, c]) => c.persistentStorage?.sync?.mode === 'activeStandby')
      .map(([name]) => name);
    expect(activeStandby, 'full profile should show an active-standby component').to.not.be.empty;

    const dependents = Object.entries(spec.components)
      .filter(([, c]) => Object.keys(c.dependsOn ?? {}).some((t) => activeStandby.includes(t)));
    expect(dependents, 'full profile should show a component co-located with it').to.not.be.empty;

    // A "healthy" dependency is only satisfiable if the target can report health.
    for (const [, component] of dependents) {
      for (const [target, dep] of Object.entries(component.dependsOn)) {
        if (dep.condition === 'healthy') {
          expect(spec.components[target].livenessProbe, `"${target}" needs a livenessProbe`).to.exist;
        }
      }
    }
  });

  it('names the owner it is given', async () => {
    const { status, stdout, stderr } = await runCli(['spec', 'generate', '--owner', OWNER]);
    expect(status, stderr).to.equal(0);
    expect(JSON.parse(stdout).owner).to.equal(OWNER);
  });

  it('refuses to run without --owner', async () => {
    const { status, stdout, stderr } = await runCli(['spec', 'generate']);
    expect(status).to.equal(1);
    expect(stdout).to.equal('');
    expect(stderr).to.match(/--owner is required/);
  });

  it('refuses an owner that cannot sign', async () => {
    const { status, stdout, stderr } = await runCli(['spec', 'generate', '--owner', 'not-an-address']);
    expect(status).to.equal(1);
    expect(stdout).to.equal('');
    expect(stderr).to.match(/not a Flux signing identity/);
  });
});

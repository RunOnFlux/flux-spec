import { expect } from 'chai';
import { ShutdownSettings, PreStopHook, LivenessProbe } from '../../src/component/lifecycle.js';
import { canonicalJson } from '../../src/canonicalJson.js';

describe('ShutdownSettings', () => {
  it('reads its field, and refuses a form without it', () => {
    expect(ShutdownSettings.from({ gracefulTimeout: 45 }).gracefulTimeout).to.equal(45);
    // @ts-expect-error a caller in plain JavaScript can leave out the field
    expect(() => ShutdownSettings.from({})).to.throw(TypeError, /gracefulTimeout/);
  });

  it('equals by its field', () => {
    expect(ShutdownSettings.from({ gracefulTimeout: 45 }).equals(ShutdownSettings.from({ gracefulTimeout: 45 }))).to.equal(true);
    expect(ShutdownSettings.from({ gracefulTimeout: 45 }).equals(ShutdownSettings.from({ gracefulTimeout: 46 }))).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass anything
    expect(ShutdownSettings.from({ gracefulTimeout: 45 }).equals({ gracefulTimeout: 45 })).to.equal(false);
  });

  it('has one form, its field required', () => {
    expect(ShutdownSettings.from({ gracefulTimeout: 45 }).toCanonical()).to.deep.equal({ gracefulTimeout: 45 });
    expect(ShutdownSettings.from({ gracefulTimeout: 45 }).serialize()).to.deep.equal({ gracefulTimeout: 45 });
  });
});

describe('PreStopHook', () => {
  /** @type {import('../../src/v9Types.js').PreStopHookData} */
  const data = { type: 'exec', cmd: ['/bin/sh', '-c', 'flush'], timeout: 20 };

  it('reads its fields frozen, and refuses a form missing one', () => {
    const hook = PreStopHook.from(data);
    expect([hook.type, hook.cmd, hook.timeout]).to.deep.equal(['exec', ['/bin/sh', '-c', 'flush'], 20]);
    expect(Object.isFrozen(hook.cmd)).to.equal(true);
    // @ts-expect-error a caller in plain JavaScript can leave out the timeout
    expect(() => PreStopHook.from({ type: 'exec', cmd: ['x'] })).to.throw(TypeError, /timeout/);
  });

  describe('equals', () => {
    it('is true for the same fields', () => {
      expect(PreStopHook.from(data).equals(PreStopHook.from(structuredClone(data)))).to.equal(true);
    });

    /** @type {[string, import('../../src/v9Types.js').PreStopHookData][]} */
    const variants = [
      ['cmd', { ...data, cmd: ['/bin/sh', '-c', 'drain'] }],
      ['timeout', { ...data, timeout: 30 }],
    ];
    for (const [field, changed] of variants) {
      it(`is false when ${field} differs`, () => {
        expect(PreStopHook.from(data).equals(PreStopHook.from(changed))).to.equal(false);
      });
    }

    it('is false when the command is longer, shorter or reordered', () => {
      expect(PreStopHook.from(data).equals(PreStopHook.from({ ...data, cmd: [...data.cmd, 'x'] }))).to.equal(false);
      expect(PreStopHook.from({ ...data, cmd: [...data.cmd, 'x'] }).equals(PreStopHook.from(data))).to.equal(false);
      expect(PreStopHook.from(data).equals(PreStopHook.from({ ...data, cmd: ['-c', '/bin/sh', 'flush'] }))).to.equal(false);
    });

    it('is false for anything that is not a pre-stop hook', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(PreStopHook.from(data).equals(data)).to.equal(false);
    });
  });

  it('has one form, every field required', () => {
    expect(PreStopHook.from(data).toCanonical()).to.deep.equal(data);
    expect(PreStopHook.from(data).serialize()).to.deep.equal(data);
  });
});

describe('LivenessProbe', () => {
  const full = {
    cmd: ['/bin/true'], interval: 30, timeout: 5, retries: 3, startPeriod: 10,
  };

  it('fills its inner defaults, and refuses a form missing a field', () => {
    expect(LivenessProbe.withDefaults({ cmd: ['/bin/true'] })).to.deep.equal(full);
    expect(LivenessProbe.withDefaults({ cmd: ['/bin/true'], retries: 5 }).retries).to.equal(5);
    // @ts-expect-error a caller in plain JavaScript can leave out the fields withDefaults supplies
    expect(() => LivenessProbe.from({ cmd: ['/bin/true'] })).to.throw(TypeError, /interval/);
  });

  describe('equals', () => {
    it('is true for the same fields', () => {
      expect(LivenessProbe.from(full).equals(LivenessProbe.from(structuredClone(full)))).to.equal(true);
    });

    const variants = {
      cmd: ['/bin/false'], interval: 15, timeout: 6, retries: 4, startPeriod: 0,
    };
    for (const [field, value] of Object.entries(variants)) {
      it(`is false when ${field} differs`, () => {
        expect(LivenessProbe.from(full).equals(LivenessProbe.from({ ...full, [field]: value }))).to.equal(false);
      });
    }

    it('is false for anything that is not a probe', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(LivenessProbe.from(full).equals(full)).to.equal(false);
    });
  });

  it('canonical carries every field; the wire form carries the command and each field off its default', () => {
    expect(LivenessProbe.from(full).toCanonical()).to.deep.equal(full);
    expect(LivenessProbe.from(full).serialize()).to.deep.equal({ cmd: ['/bin/true'] });
    expect(LivenessProbe.from({ ...full, interval: 15, retries: 5 }).serialize()).to.deep.equal({ cmd: ['/bin/true'], interval: 15, retries: 5 });
  });

  it('enters a signed form only through toCanonical', () => {
    expect(() => canonicalJson({ probe: LivenessProbe.from(full) })).to.throw(TypeError, /probe/);
  });
});

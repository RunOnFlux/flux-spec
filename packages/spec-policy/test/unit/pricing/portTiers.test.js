import { expect } from 'chai';
import { classifyPort, PORT_TIER } from '../../../src/pricing/portTiers.js';

describe('classifyPort', () => {
  it('exposes PORT_TIER constants with the canonical string values', () => {
    // The tier enum values are load-bearing across the package —
    // breakdown fields use "standard" and "premium" as string keys.
    // Pinning the values here catches accidental renames that would
    // silently misalign with tag names in PriceMessage or with
    // consumers reading the breakdown shape.
    expect(PORT_TIER.STANDARD).to.equal('standard');
    expect(PORT_TIER.PREMIUM).to.equal('premium');
  });

  it('returns "premium" for privileged Unix ports', () => {
    // Ports 0-1023 are in the Unix privileged range and always
    // classified as premium. Tested at boundary and interior.
    expect(classifyPort(0)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(22)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(80)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(443)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(1023)).to.equal(PORT_TIER.PREMIUM);
  });

  it('returns "standard" for port 1024 (first unprivileged)', () => {
    expect(classifyPort(1024)).to.equal(PORT_TIER.STANDARD);
  });

  it('returns "premium" for individually listed ports', () => {
    // Memorable HTTP and IRC ports. If any of these is removed
    // from the SpecConstraintsV9 list, this test fails and the
    // rate card effectively changes.
    expect(classifyPort(8080)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(8081)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(8443)).to.equal(PORT_TIER.PREMIUM);
    expect(classifyPort(6667)).to.equal(PORT_TIER.PREMIUM);
  });

  it('returns "standard" for ports adjacent to premium individuals', () => {
    // 8079 is not premium even though 8080 is. Adjacency tests
    // catch off-by-one mistakes in the premiumPorts constant.
    expect(classifyPort(8079)).to.equal(PORT_TIER.STANDARD);
    expect(classifyPort(8082)).to.equal(PORT_TIER.STANDARD);
    expect(classifyPort(6666)).to.equal(PORT_TIER.STANDARD);
    expect(classifyPort(6668)).to.equal(PORT_TIER.STANDARD);
  });

  it('returns "standard" for typical user ports', () => {
    expect(classifyPort(3000)).to.equal(PORT_TIER.STANDARD);
    expect(classifyPort(9000)).to.equal(PORT_TIER.STANDARD);
    expect(classifyPort(32000)).to.equal(PORT_TIER.STANDARD);
    expect(classifyPort(65535)).to.equal(PORT_TIER.STANDARD);
  });

  it('rejects non-integer hostPort input', () => {
    expect(() => classifyPort(1.5)).to.throw(TypeError, /integer/);
    // @ts-expect-error a caller in plain JavaScript can pass a non-number
    expect(() => classifyPort('8080')).to.throw(TypeError, /integer/);
    // @ts-expect-error a caller in plain JavaScript can pass a non-number
    expect(() => classifyPort(null)).to.throw(TypeError, /integer/);
  });
});

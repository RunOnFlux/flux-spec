import { expect } from 'chai';
import {
  BANNED_HOST_PORTS, isBannedHostPort, PREMIUM_HOST_PORTS, isPremiumHostPort,
} from '../src/hostPorts.js';

describe('BANNED_HOST_PORTS', () => {
  it('includes the FluxOS internal port ranges', () => {
    const { ranges } = BANNED_HOST_PORTS;
    // FluxOS API, frontend, and zelflux-reserved service ranges
    expect(ranges).to.deep.include([16100, 16299]);
    expect(ranges).to.deep.include([26100, 26299]);
    expect(ranges).to.deep.include([30000, 30099]);
  });

  it('includes infrastructure-sensitive individual ports', () => {
    const { individual } = BANNED_HOST_PORTS;
    // SSH, SMTP, RDP, MongoDB, etc.
    expect(individual).to.include(22);
    expect(individual).to.include(25);
    expect(individual).to.include(3389);
    expect(individual).to.include(27017);
  });
});

describe('isBannedHostPort', () => {
  it('rejects ports inside FluxOS internal ranges', () => {
    expect(isBannedHostPort(16100)).to.be.true;
    expect(isBannedHostPort(16200)).to.be.true;
    expect(isBannedHostPort(16299)).to.be.true;
    expect(isBannedHostPort(26150)).to.be.true;
    expect(isBannedHostPort(30050)).to.be.true;
  });

  it('accepts ports immediately outside internal ranges', () => {
    expect(isBannedHostPort(16099)).to.be.false;
    expect(isBannedHostPort(16300)).to.be.false;
    expect(isBannedHostPort(26099)).to.be.false;
    expect(isBannedHostPort(26300)).to.be.false;
    expect(isBannedHostPort(29999)).to.be.false;
    expect(isBannedHostPort(30100)).to.be.false;
  });

  it('rejects individually banned infrastructure ports', () => {
    expect(isBannedHostPort(22)).to.be.true;
    expect(isBannedHostPort(25)).to.be.true;
    expect(isBannedHostPort(3389)).to.be.true;
    expect(isBannedHostPort(27017)).to.be.true;
  });

  it('accepts ordinary user ports', () => {
    expect(isBannedHostPort(8080)).to.be.false;
    expect(isBannedHostPort(9000)).to.be.false;
    expect(isBannedHostPort(32000)).to.be.false;
    expect(isBannedHostPort(40000)).to.be.false;
  });
});

describe('PREMIUM_HOST_PORTS', () => {
  it('includes the Unix privileged range (0-1023)', () => {
    const { ranges } = PREMIUM_HOST_PORTS;
    expect(ranges).to.deep.include([0, 1023]);
  });

  it('includes memorable HTTP and IRC ports', () => {
    const { individual } = PREMIUM_HOST_PORTS;
    expect(individual).to.include(8080);
    expect(individual).to.include(8081);
    expect(individual).to.include(8443);
    expect(individual).to.include(6667);
  });
});

describe('isPremiumHostPort', () => {
  it('classifies ports in the Unix privileged range as premium', () => {
    expect(isPremiumHostPort(0)).to.be.true;
    expect(isPremiumHostPort(1)).to.be.true;
    expect(isPremiumHostPort(22)).to.be.true;
    expect(isPremiumHostPort(80)).to.be.true;
    expect(isPremiumHostPort(443)).to.be.true;
    expect(isPremiumHostPort(1023)).to.be.true;
  });

  it('classifies port 1024 (first unprivileged) as standard', () => {
    expect(isPremiumHostPort(1024)).to.be.false;
  });

  it('classifies individually listed premium ports as premium', () => {
    expect(isPremiumHostPort(8080)).to.be.true;
    expect(isPremiumHostPort(8081)).to.be.true;
    expect(isPremiumHostPort(8443)).to.be.true;
    expect(isPremiumHostPort(6667)).to.be.true;
  });

  it('classifies ports adjacent to the premium individuals as standard', () => {
    expect(isPremiumHostPort(8079)).to.be.false;
    expect(isPremiumHostPort(8082)).to.be.false;
    expect(isPremiumHostPort(8442)).to.be.false;
    expect(isPremiumHostPort(8444)).to.be.false;
    expect(isPremiumHostPort(6666)).to.be.false;
    expect(isPremiumHostPort(6668)).to.be.false;
  });

  it('classifies typical user ports as standard', () => {
    expect(isPremiumHostPort(3000)).to.be.false;
    expect(isPremiumHostPort(9000)).to.be.false;
    expect(isPremiumHostPort(32000)).to.be.false;
    expect(isPremiumHostPort(40000)).to.be.false;
    expect(isPremiumHostPort(65535)).to.be.false;
  });

  it('is independent of isBannedHostPort — a port can be premium but not banned, or banned but not premium, or neither', () => {
    // Port 22 is premium (0-1023 range) AND banned (SSH)
    expect(isPremiumHostPort(22)).to.be.true;
    expect(isBannedHostPort(22)).to.be.true;

    // Port 8080 is premium (individual) but NOT banned
    expect(isPremiumHostPort(8080)).to.be.true;
    expect(isBannedHostPort(8080)).to.be.false;

    // Port 16150 is banned (internal range) but NOT premium
    expect(isPremiumHostPort(16150)).to.be.false;
    expect(isBannedHostPort(16150)).to.be.true;

    // Port 9000 is neither
    expect(isPremiumHostPort(9000)).to.be.false;
    expect(isBannedHostPort(9000)).to.be.false;
  });
});

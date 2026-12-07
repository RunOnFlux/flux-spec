import { expect } from 'chai';
import { BANNED_HOST_PORTS, isBannedHostPort } from '../src/bannedHostPorts.js';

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

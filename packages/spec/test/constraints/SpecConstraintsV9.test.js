import { expect } from 'chai';
import { SpecConstraintsV9 } from '../../src/constraints/SpecConstraintsV9.js';
import { NodeTierV9 } from '../../src/constraints/NodeTierV9.js';
import { PLATFORM_VOLUME_ENTRIES } from '../../src/platformVolumeEntries.js';

describe('SpecConstraintsV9', () => {
  describe('resourceLimits', () => {
    it('matches NodeTierV9.maxAppResources()', () => {
      expect(SpecConstraintsV9.resourceLimits).to.deep.equal(
        NodeTierV9.maxAppResources(),
      );
    });

    it('has expected values', () => {
      const limits = SpecConstraintsV9.resourceLimits;
      expect(limits.cpu).to.equal(14);
      expect(limits.memoryMb).to.equal(57000);
      expect(limits.diskGb).to.equal(780);
    });
  });

  describe('reservedMountSources', () => {
    it('is the volume root, its parent, and every platform entry', () => {
      expect(SpecConstraintsV9.reservedMountSources)
        .to.deep.equal(['.', '..', ...PLATFORM_VOLUME_ENTRIES]);
    });

    it('takes nothing from the owner that the platform does not use', () => {
      // 'backups' has never been a platform directory; 11 permanent messages
      // name it as a legacy mount.
      expect(SpecConstraintsV9.reservedMountSources).to.not.include('backups');
    });
  });

  describe('bannedPorts', () => {
    it('includes the FluxOS internal port ranges', () => {
      const { ranges } = SpecConstraintsV9.bannedPorts;
      // FluxOS API, frontend, and zelflux-reserved service ranges
      expect(ranges).to.deep.include([16100, 16299]);
      expect(ranges).to.deep.include([26100, 26299]);
      expect(ranges).to.deep.include([30000, 30099]);
    });

    it('includes infrastructure-sensitive individual ports', () => {
      const { individual } = SpecConstraintsV9.bannedPorts;
      // SSH, SMTP, RDP, MongoDB, Docker daemon, etc.
      expect(individual).to.include(22);
      expect(individual).to.include(25);
      expect(individual).to.include(3389);
      expect(individual).to.include(27017);
      expect(individual).to.include(2375);
      expect(individual).to.include(2376);
    });
  });

  describe('isBannedPort', () => {
    it('rejects ports inside FluxOS internal ranges', () => {
      expect(SpecConstraintsV9.isBannedPort(16100)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(16200)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(16299)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(26150)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(30050)).to.be.true;
    });

    it('accepts ports immediately outside internal ranges', () => {
      expect(SpecConstraintsV9.isBannedPort(16099)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(16300)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(26099)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(26300)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(29999)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(30100)).to.be.false;
    });

    it('rejects individually banned infrastructure ports', () => {
      expect(SpecConstraintsV9.isBannedPort(22)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(25)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(3389)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(27017)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(2375)).to.be.true;
    });

    it('accepts ordinary user ports', () => {
      expect(SpecConstraintsV9.isBannedPort(8080)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(9000)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(32000)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(40000)).to.be.false;
    });
  });

  describe('premiumPorts', () => {
    it('includes the Unix privileged range (0-1023)', () => {
      const { ranges } = SpecConstraintsV9.premiumPorts;
      expect(ranges).to.deep.include([0, 1023]);
    });

    it('includes memorable HTTP and IRC ports', () => {
      const { individual } = SpecConstraintsV9.premiumPorts;
      expect(individual).to.include(8080);
      expect(individual).to.include(8081);
      expect(individual).to.include(8443);
      expect(individual).to.include(6667);
    });
  });

  describe('isPremiumPort', () => {
    it('classifies ports in the Unix privileged range as premium', () => {
      expect(SpecConstraintsV9.isPremiumPort(0)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(1)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(22)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(80)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(443)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(1023)).to.be.true;
    });

    it('classifies port 1024 (first unprivileged) as standard', () => {
      expect(SpecConstraintsV9.isPremiumPort(1024)).to.be.false;
    });

    it('classifies individually listed premium ports as premium', () => {
      expect(SpecConstraintsV9.isPremiumPort(8080)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(8081)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(8443)).to.be.true;
      expect(SpecConstraintsV9.isPremiumPort(6667)).to.be.true;
    });

    it('classifies ports adjacent to the premium individuals as standard', () => {
      expect(SpecConstraintsV9.isPremiumPort(8079)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(8082)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(8442)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(8444)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(6666)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(6668)).to.be.false;
    });

    it('classifies typical user ports as standard', () => {
      expect(SpecConstraintsV9.isPremiumPort(3000)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(9000)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(32000)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(40000)).to.be.false;
      expect(SpecConstraintsV9.isPremiumPort(65535)).to.be.false;
    });

    it('is independent of isBannedPort — a port can be premium but not banned, or banned but not premium, or neither', () => {
      // Port 22 is premium (0-1023 range) AND banned (SSH)
      expect(SpecConstraintsV9.isPremiumPort(22)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(22)).to.be.true;

      // Port 8080 is premium (individual) but NOT banned
      expect(SpecConstraintsV9.isPremiumPort(8080)).to.be.true;
      expect(SpecConstraintsV9.isBannedPort(8080)).to.be.false;

      // Port 16150 is banned (internal range) but NOT premium
      expect(SpecConstraintsV9.isPremiumPort(16150)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(16150)).to.be.true;

      // Port 9000 is neither
      expect(SpecConstraintsV9.isPremiumPort(9000)).to.be.false;
      expect(SpecConstraintsV9.isBannedPort(9000)).to.be.false;
    });
  });
});

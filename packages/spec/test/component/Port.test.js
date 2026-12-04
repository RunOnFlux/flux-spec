import { expect } from 'chai';
import { Port, MeshPort } from '../../src/component/Port.js';
import { canonicalJson } from '../../src/canonicalJson.js';

describe('Port', () => {
  const data = { containerPort: 80, hostPort: 31000, protocol: 'tcp' };

  it('reads its fields, and refuses a form missing one, which withDefaults supplies', () => {
    const port = Port.from(data);
    expect([port.containerPort, port.hostPort, port.protocol]).to.deep.equal([80, 31000, 'tcp']);
    expect(() => Port.from({ containerPort: 80, hostPort: 31000 })).to.throw(TypeError, /protocol/);
    expect(Port.withDefaults({ containerPort: 80, hostPort: 31000 })).to.deep.equal(data);
    expect(Port.withDefaults({ containerPort: 80, hostPort: 31000, protocol: 'udp' }).protocol).to.equal('udp');
  });

  describe('equals', () => {
    it('is true for the same fields', () => {
      expect(Port.from(data).equals(Port.from({ ...data }))).to.equal(true);
    });

    for (const [field, value] of Object.entries({ containerPort: 81, hostPort: 31001, protocol: 'udp' })) {
      it(`is false when ${field} differs`, () => {
        expect(Port.from(data).equals(Port.from({ ...data, [field]: value }))).to.equal(false);
      });
    }

    it('is false for anything that is not a port, a mesh port included', () => {
      expect(Port.from(data).equals(null)).to.equal(false);
      expect(Port.from(data).equals(data)).to.equal(false);
      expect(Port.from(data).equals(MeshPort.from({ containerPort: 80, protocol: 'tcp' }))).to.equal(false);
    });
  });

  it('canonical carries every field; the wire form omits the default protocol', () => {
    expect(Port.from(data).toCanonical()).to.deep.equal(data);
    expect(Port.from(data).serialize()).to.deep.equal({ containerPort: 80, hostPort: 31000 });
    expect(Port.from({ ...data, protocol: 'udp' }).serialize()).to.deep.equal({ ...data, protocol: 'udp' });
  });

  it('enters a signed form only through toCanonical', () => {
    expect(() => canonicalJson({ port: Port.from(data) })).to.throw(TypeError, /port/);
  });
});

describe('MeshPort', () => {
  const data = { containerPort: 2380, protocol: 'tcp' };

  it('reads its fields, and refuses a form missing one, which withDefaults supplies', () => {
    const port = MeshPort.from(data);
    expect([port.containerPort, port.protocol]).to.deep.equal([2380, 'tcp']);
    expect(() => MeshPort.from({ containerPort: 2380 })).to.throw(TypeError, /protocol/);
    expect(MeshPort.withDefaults({ containerPort: 2380 })).to.deep.equal(data);
  });

  it('equals by every field', () => {
    expect(MeshPort.from(data).equals(MeshPort.from({ ...data }))).to.equal(true);
    expect(MeshPort.from(data).equals(MeshPort.from({ ...data, containerPort: 2381 }))).to.equal(false);
    expect(MeshPort.from(data).equals(MeshPort.from({ ...data, protocol: 'udp' }))).to.equal(false);
    expect(MeshPort.from(data).equals(data)).to.equal(false);
  });

  it('canonical carries every field; the wire form omits the default protocol', () => {
    expect(MeshPort.from(data).toCanonical()).to.deep.equal(data);
    expect(MeshPort.from(data).serialize()).to.deep.equal({ containerPort: 2380 });
    expect(MeshPort.from({ ...data, protocol: 'udp' }).serialize()).to.deep.equal({ containerPort: 2380, protocol: 'udp' });
  });
});

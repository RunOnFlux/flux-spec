import { expect } from 'chai';
import { DEFAULT_NODE_API_PORT, canonicalNodeAddress, nodeAddressesMatch } from '../src/nodeAddress.js';

describe('node addresses', () => {
  it('puts a bare IP at the default API port and leaves an address with a port as it is', () => {
    expect(DEFAULT_NODE_API_PORT).to.equal(16_127);
    expect(canonicalNodeAddress('1.2.3.4')).to.equal('1.2.3.4:16127');
    expect(canonicalNodeAddress('1.2.3.4:16197')).to.equal('1.2.3.4:16197');
    expect(canonicalNodeAddress('')).to.equal(null);
    expect(canonicalNodeAddress(undefined)).to.equal(null);
  });

  it('matches two addresses exactly when their canonical forms are equal', () => {
    expect(nodeAddressesMatch('1.2.3.4', '1.2.3.4:16127')).to.equal(true);
    expect(nodeAddressesMatch('1.2.3.4', '1.2.3.4:16197')).to.equal(false);
    expect(nodeAddressesMatch('1.2.3.4:16197', '1.2.3.4:16197')).to.equal(true);
    expect(nodeAddressesMatch('1.2.3.4', null)).to.equal(false);
  });
});

import { expect } from 'chai';
import { signBtcMessage } from '../src/index.js';
import { TestTransportNode } from '../src/testing/index.js';

// An optional field of an input object reads the same left out or passed as
// undefined. Each case passes undefined for every optional field it names and
// expects the answer given with the field left out; the type check of this
// file holds the declarations to it.

describe('an optional input field passed as undefined reads as left out', () => {
  it('a message signature without compressed', () => {
    const privateKey = new Uint8Array(32).fill(1);
    expect(signBtcMessage('flux', privateKey, { compressed: undefined })).to.equal(signBtcMessage('flux', privateKey, {}));
  });

  it('a test transport node without a chain name, and an offer without a timestamp', async () => {
    const node = await TestTransportNode.create({ name: undefined });
    const offer = node.offer({ appName: 'app', fluxID: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', timestamp: undefined });
    expect(offer.timestamp).to.be.a('number');
  });
});

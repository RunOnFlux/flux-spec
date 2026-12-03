import { expect } from 'chai';
import { parseDuration } from '../src/duration.js';

describe('parseDuration', () => {
  it('turns each unit into seconds', () => {
    expect(parseDuration('5s')).to.equal(5);
    expect(parseDuration('30m')).to.equal(1800);
    expect(parseDuration('8h')).to.equal(28800);
    expect(parseDuration('0s')).to.equal(0);
  });

  it('refuses anything but digits followed by one of s, m or h', () => {
    for (const bad of ['', '5', 'm', '5d', '5ms', '5 m', '-5s', '5.5s', ' 5s', '5sx']) {
      expect(() => parseDuration(bad), bad).to.throw(Error, 'Invalid duration format');
    }
  });
});

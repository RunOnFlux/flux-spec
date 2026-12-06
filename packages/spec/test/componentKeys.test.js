import { assert, expect } from 'chai';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../src/ValidationError.js';
import { componentKeysFor, formerNamesFor, isComponentKey } from '../src/componentKeys.js';
import { meshComponentSlot } from '../src/mesh.js';
import { Chain } from '../src/Chain.js';

const IDENTITY = 'biksl5zyuklrcb5o5s5zlggmzjpb47fcri4kzqiye7z3woejvlf3q';
const H1 = '1'.repeat(64);
const H2 = '2'.repeat(64);
const H3 = '3'.repeat(64);

// `c` and the lower-case RFC 4648 base32 of sha256("flux-component\n" +
// identity + "\n" + message hash + "\n" + name), computed with Python's hashlib
// and base64, not with this library.
const MINTED = {
  web1: 'c2hzguhj2vzze4onvtc5qhnarlk2vlfmpgtku6yant2aakocssqta',
  db1: 'cc34rwv5kh5rjhzvicl3tjn7ygpxqn7ipem2cdnfufy3fzgisf5lq',
  cache2: 'cn2qpt3bl24k6ljjkll6yhnbzdkoroefg3mlve5kzg5kv46buwr7q',
  web2: 'cavdbeltxfle3ne2nd2gdv4bdjgjof2ehhxgingues44svbimx5ba',
  web3: 'cyogust7evy7nrfgnooobj5o65nnjkgvc5hyemfi4aaebeiwrme4a',
};

/**
 * A v9 spec with these components: name -> renamedFrom (null for none).
 * @param {Record<string, string | null>} components
 */
function specWith(components) {
  /** @type {Record<string, import('../src/v9Types.js').AppComponentV9Wire>} */
  const blobs = {};
  for (const [name, renamedFrom] of Object.entries(components)) {
    blobs[name] = {
      name, image: 'nginx:latest', cpu: 0.5, memory: 300, ...(renamedFrom === null ? {} : { renamedFrom }),
    };
  }
  return FluxAppSpecV9.fromSubmission({
    version: 9,
    name: 'my-app',
    description: 'component keys',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: blobs,
  }, { chain: Chain.MAIN });
}

/**
 * @param {FluxAppSpecV9} spec
 * @param {Map<string, string> | null} previous
 * @param {string} messageHash
 */
function keysOf(spec, previous, messageHash) {
  return Object.fromEntries(componentKeysFor(spec, { previous, appIdentity: IDENTITY, messageHash }));
}

/** @param {() => unknown} fn */
function refusal(fn) {
  try {
    fn();
  } catch (error) {
    assert.instanceOf(error, ValidationError);
    return error;
  }
  throw new Error('expected a refusal');
}

describe('componentKeysFor', () => {
  before(function compileSchemasOnce() {
    this.timeout(30000);
    specWith({ web: null });
  });

  describe('a registration', () => {
    it('mints every component\'s key from the registration message', () => {
      expect(keysOf(specWith({ web: null, db: null }), null, H1)).to.deep.equal({ web: MINTED.web1, db: MINTED.db1 });
    });

    it('refuses renamedFrom, naming the component: there is no predecessor', () => {
      const error = refusal(() => keysOf(specWith({ web: 'frontend' }), null, H1));
      expect(error.message).to.match(/components\.web\.renamedFrom: /);
      expect(error.message).to.match(/registration/);
    });
  });

  describe('an update', () => {
    const previous = new Map([['web', MINTED.web1], ['db', MINTED.db1]]);

    it('keeps the key of each component that keeps its name', () => {
      expect(keysOf(specWith({ web: null, db: null }), previous, H2)).to.deep.equal({ web: MINTED.web1, db: MINTED.db1 });
    });

    it('keeps a renamed component\'s key under its new name', () => {
      expect(keysOf(specWith({ frontend: 'web', db: null }), previous, H2)).to.deep.equal({ frontend: MINTED.web1, db: MINTED.db1 });
    });

    it('gives a new component of a renamed component\'s old name a key of its own', () => {
      expect(keysOf(specWith({ frontend: 'web', web: null, db: null }), previous, H2))
        .to.deep.equal({ frontend: MINTED.web1, web: MINTED.web2, db: MINTED.db1 });
    });

    it('swaps two components\' names without swapping what they hold', () => {
      expect(keysOf(specWith({ web: 'db', db: 'web' }), previous, H2)).to.deep.equal({ web: MINTED.db1, db: MINTED.web1 });
    });

    it('mints a component the update adds from the update\'s message', () => {
      expect(keysOf(specWith({ web: null, db: null, cache: null }), previous, H2))
        .to.deep.equal({ web: MINTED.web1, db: MINTED.db1, cache: MINTED.cache2 });
    });

    it('drops a removed component\'s key, and a name added again later never reaches it', () => {
      const removed = keysOf(specWith({ db: null }), previous, H2);
      expect(removed).to.deep.equal({ db: MINTED.db1 });
      const readded = keysOf(specWith({ web: null, db: null }), new Map(Object.entries(removed)), H3);
      expect(readded).to.deep.equal({ web: MINTED.web3, db: MINTED.db1 });
      expect(readded['web']).to.not.equal(MINTED.web1);
    });

    it('does not depend on the order the spec lists its components in', () => {
      expect(keysOf(specWith({ web: null, frontend: 'db' }), previous, H2))
        .to.deep.equal(keysOf(specWith({ frontend: 'db', web: null }), previous, H2));
    });

    it('refuses a renamedFrom that names no predecessor component', () => {
      const error = refusal(() => keysOf(specWith({ frontend: 'api', db: null }), previous, H2));
      expect(error.message).to.match(/components\.frontend\.renamedFrom: /);
      expect(error.message).to.match(/api/);
    });

    it('refuses two components continuing one predecessor, naming both', () => {
      const error = refusal(() => keysOf(specWith({ frontend: 'web', site: 'web' }), previous, H2));
      expect(error.message).to.match(/components\.frontend\.renamedFrom: /);
      expect(error.message).to.match(/components\.site\.renamedFrom: /);
    });

    it('continues a legacy component whose name carries capitals', () => {
      const legacy = new Map([['LegacyApp', 'LegacyApp']]);
      expect(keysOf(specWith({ legacyapp: 'LegacyApp' }), legacy, H2)).to.deep.equal({ legacyapp: 'LegacyApp' });
    });
  });

  describe('its inputs', () => {
    const spec = () => specWith({ web: null });

    it('refuses a previous map that is not a Map', () => {
      // @ts-expect-error a caller in plain JavaScript can pass the previous keys as a plain object
      expect(() => componentKeysFor(spec(), { previous: { web: MINTED.web1 }, appIdentity: IDENTITY, messageHash: H2 })).to.throw(TypeError, /previous must be a Map/);
    });

    it('refuses a missing app identity', () => {
      expect(() => componentKeysFor(spec(), { previous: null, messageHash: H1 })).to.throw(TypeError, /appIdentity/);
      expect(() => componentKeysFor(spec(), { previous: null, appIdentity: '', messageHash: H1 })).to.throw(TypeError, /appIdentity/);
    });

    it('mints from the identity of an app registered before v9, which is its name', () => {
      const keys = keysOf(specWith({ web: null }), null, H1);
      const legacy = Object.fromEntries(componentKeysFor(specWith({ web: null }), { previous: null, appIdentity: 'MyApp', messageHash: H1 }));
      expect(isComponentKey(legacy['web'])).to.equal(true);
      expect(legacy['web'], 'the identity is part of what the key is minted from').to.not.equal(keys['web']);
    });

    it('refuses a missing or malformed message hash', () => {
      expect(() => componentKeysFor(spec(), { previous: null, appIdentity: IDENTITY })).to.throw(TypeError, /messageHash/);
      expect(() => componentKeysFor(spec(), { previous: null, appIdentity: IDENTITY, messageHash: 'sha256:abc' })).to.throw(TypeError, /messageHash/);
    });
  });
});

// Two new components whose first keys share a mesh address, and two legacy
// names that share one, found by search in Python for app `my-app`, message H1.
const SLOT_PAIR = {
  first: 'c36934',
  second: 'c59423',
  firstKey: 'cq43ktmyqgklfcrtyvjt4vhe2gzoc2c3luvcjxifjjk6zoeyu3ffq',
  secondFirstKey: 'cl4m3ttx5djdclkfyc7fgzfmwuzhlxyj765ppd4wmu4cg45jlkuva',
  secondKey: 'c6sqjqzmrobldqehey56qwlnnfavnbo7x3tajt56ouhovpd47c4tq',
  slot: 4126540897,
  secondSlot: 3506964742,
};

describe('componentKeysFor and mesh addresses', () => {
  it('holds the vectors this rests on: the two first keys share a mesh address', () => {
    expect(meshComponentSlot('my-app', SLOT_PAIR.firstKey)).to.equal(SLOT_PAIR.slot);
    expect(meshComponentSlot('my-app', SLOT_PAIR.secondFirstKey)).to.equal(SLOT_PAIR.slot);
  });

  it('mints a new component again until its mesh address is free, the same on every node', () => {
    const keys = keysOf(specWith({ [SLOT_PAIR.first]: null, [SLOT_PAIR.second]: null }), null, H1);
    expect(keys).to.deep.equal({ [SLOT_PAIR.first]: SLOT_PAIR.firstKey, [SLOT_PAIR.second]: SLOT_PAIR.secondKey });
    const second = keys[SLOT_PAIR.second];
    assert.exists(second);
    expect(meshComponentSlot('my-app', second)).to.equal(SLOT_PAIR.secondSlot);
  });

  it('keeps minting until the address is free, however many tries that takes', () => {
    // Found by search in Python: t1790912's key holds t3785625's first address
    // and t344745's key its second, so t3785625 takes its third key.
    const keys = keysOf(specWith({ t1790912: null, t344745: null, t3785625: null }), null, H1);
    expect(keys).to.deep.equal({
      t1790912: 'ctqf46zu5kt6zlph6fmhwww5kpeyekikmi5764h5xevidmcqs3k4q',
      t344745: 'clnvnw2whxii2d7myvizubwhdslyf7rmr2q67zsvfuy6te5elf2ga',
      t3785625: 'cv6cemxqzhkwxgm6vqy6373cdowpefxjprvbcacu6e4c7fp5tkooq',
    });
    const { t1790912: firstHolder, t344745: secondHolder } = keys;
    assert.exists(firstHolder);
    assert.exists(secondHolder);
    expect(meshComponentSlot('my-app', 'czxjjwjia5m4rzqjtq2wbt2bzp7pjdtvn33nh2erwetx5vtwkmpja'), 'its first key')
      .to.equal(meshComponentSlot('my-app', firstHolder));
    expect(meshComponentSlot('my-app', 'cs3bymhzv2btnwceqw3cl4vbj6btf4o3dzoahffsp62fgph7qmh2a'), 'its second key')
      .to.equal(meshComponentSlot('my-app', secondHolder));
  });

  it('mints in name order, whatever order the spec lists the components in', () => {
    expect(keysOf(specWith({ [SLOT_PAIR.second]: null, [SLOT_PAIR.first]: null }), null, H1))
      .to.deep.equal({ [SLOT_PAIR.first]: SLOT_PAIR.firstKey, [SLOT_PAIR.second]: SLOT_PAIR.secondKey });
  });

  it('moves a new component off an address a continuing component holds', () => {
    const previous = new Map([[SLOT_PAIR.first, SLOT_PAIR.firstKey]]);
    expect(keysOf(specWith({ [SLOT_PAIR.first]: null, [SLOT_PAIR.second]: null }), previous, H1)[SLOT_PAIR.second])
      .to.equal(SLOT_PAIR.secondKey);
  });

  it('refuses two continuing components that share an address, naming both: their keys cannot change', () => {
    const previous = new Map([['L13274', 'L13274'], ['L18122', 'L18122']]);
    const error = refusal(() => keysOf(specWith({ l13274: 'L13274', l18122: 'L18122' }), previous, H2));
    expect(error.message).to.match(/l13274/);
    expect(error.message).to.match(/l18122/);
    expect(error.message).to.match(/mesh address/);
  });
});

describe('isComponentKey', () => {
  it('accepts a minted key', () => {
    for (const key of Object.values(MINTED)) expect(isComponentKey(key), key).to.equal(true);
  });

  it('refuses an app identity, a name, and a minted key spelled another way', () => {
    expect(isComponentKey(IDENTITY)).to.equal(false);
    expect(isComponentKey('web')).to.equal(false);
    expect(isComponentKey(MINTED.web1.toUpperCase())).to.equal(false);
    expect(isComponentKey(`${MINTED.web1.slice(0, -1)}b`)).to.equal(false);
    expect(isComponentKey(MINTED.web1.slice(0, 27))).to.equal(false);
  });
});

describe('formerNamesFor', () => {
  const K1 = MINTED.web1;
  const K2 = MINTED.db1;
  const K3 = MINTED.cache2;

  /**
   * The former names after one version: name -> key maps in, key -> names out.
   * @param {Record<string, string>} keys
   * @param {Record<string, string> | null} previous
   * @param {Record<string, string[]> | null} [previousFormerNames]
   */
  function after(keys, previous, previousFormerNames = null) {
    return Object.fromEntries(formerNamesFor(new Map(Object.entries(keys)), {
      previous: previous === null ? null : new Map(Object.entries(previous)),
      previousFormerNames: previousFormerNames === null ? null : new Map(Object.entries(previousFormerNames)),
    }));
  }

  it('gives a registration none', () => {
    expect(after({ web: K1, db: K2 }, null)).to.deep.equal({});
  });

  it('gives a renamed component the name it held in the version the update supersedes', () => {
    expect(after({ site: K1, db: K2 }, { web: K1, db: K2 })).to.deep.equal({ [K1]: ['web'] });
  });

  it('carries a component\'s former names through a version that keeps its name', () => {
    expect(after({ site: K1 }, { site: K1 }, { [K1]: ['web'] })).to.deep.equal({ [K1]: ['web'] });
  });

  it('lists the names in the order the component last held them, oldest first', () => {
    expect(after({ www: K1 }, { site: K1 }, { [K1]: ['web'] })).to.deep.equal({ [K1]: ['web', 'site'] });
  });

  it('does not list the name a component holds, and moves a name held again to the end', () => {
    expect(after({ web: K1 }, { site: K1 }, { [K1]: ['web'] })).to.deep.equal({ [K1]: ['site'] });
    expect(after({ www: K1 }, { web: K1 }, { [K1]: ['site'] })).to.deep.equal({ [K1]: ['site', 'web'] });
  });

  it('gives a new component under a renamed component\'s old name none', () => {
    expect(after({ site: K1, web: K3 }, { web: K1 })).to.deep.equal({ [K1]: ['web'] });
  });

  it('swaps two components\' names without swapping their former names', () => {
    expect(after({ a: K2, b: K1 }, { a: K1, b: K2 }, { [K1]: ['x'] }))
      .to.deep.equal({ [K1]: ['x', 'a'], [K2]: ['b'] });
  });

  it('drops a removed component\'s former names, so a name added again later holds none', () => {
    expect(after({ db: K2 }, { site: K1, db: K2 }, { [K1]: ['web'] })).to.deep.equal({});
    expect(after({ db: K2, site: K3 }, { db: K2 }, {})).to.deep.equal({});
  });

  it('refuses inputs that are not Maps', () => {
    // @ts-expect-error a caller in plain JavaScript can pass the keys as a plain object
    expect(() => formerNamesFor({ web: K1 }, { previous: null, previousFormerNames: null }))
      .to.throw(TypeError, /keys must be a Map/);
    // @ts-expect-error a caller in plain JavaScript can pass the previous keys as a plain object
    expect(() => formerNamesFor(new Map(), { previous: {}, previousFormerNames: null }))
      .to.throw(TypeError, /previous must be a Map/);
    // @ts-expect-error a caller in plain JavaScript can pass the former names as a plain object
    expect(() => formerNamesFor(new Map(), { previous: null, previousFormerNames: {} }))
      .to.throw(TypeError, /previousFormerNames must be a Map/);
  });
});

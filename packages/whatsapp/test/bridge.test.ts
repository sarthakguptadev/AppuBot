import { describe, expect, it } from 'vitest';
import { expandAppStateKeys, hkdf, LTHashAntiTampering, md5 } from '../src/bridge.js';

/** Expected values computed separately with Python's hmac and hashlib (HKDF written out by hand), not with this code. */
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('md5 and hkdf', () => {
  it('match known answers', () => {
    expect(hex(md5(Buffer.from('AppuBot')))).toBe('4bde684af70c7688517cf993fdf8dc5e');
    // RFC 5869 test case 1
    const ikm = Buffer.alloc(22, 0x0b);
    const salt = Uint8Array.from({ length: 13 }, (_, i) => i);
    const info = Uint8Array.from({ length: 10 }, (_, i) => 0xf0 + i);
    expect(hex(hkdf(ikm, 42, { salt, info }))).toBe('3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
    expect(hex(hkdf(Buffer.alloc(32), 112, { info: 'WhatsApp Image Keys' }))).toBe(
      'a056b2e5cd64d4545d08f2503a042e759fd66b8025ea8b52777ab7efc2e748eb97639b1c96ecb902a5e235d99179a6f97d206170eaff865940556ddd27f8770a28a46cc1281865e5c586a74bf60bc08ed678ecb96a45d95f502942b57e4ca8ab85e4cc41ee77b9c7a93657572b53838a',
    );
  });
});

describe('expandAppStateKeys', () => {
  it('splits 160 bytes of "WhatsApp Mutation Keys" into five keys', () => {
    const keys = expandAppStateKeys(Uint8Array.from({ length: 32 }, (_, i) => i));
    const all = '61387bcf643616a68bd611a45516b3980418323087d78bf08c615645549434b4900ba2843ba5fb0cee55cf2a4de9503dce68187d3f6b95b420b008bde66f5a20d0879f6b61f0bcba79faad3f47a8a768fd7fc04a6cc8b3ecefedfa087413226f69b2e91be6587307c43c29b027a71fdd55be25f07ca726714115430d23093071693845bdd996652aca9ca0b96d0f081abf29943303c5eb19bdb84f38b24c32ab';
    expect([keys.indexKey, keys.valueEncryptionKey, keys.valueMacKey, keys.snapshotMacKey, keys.patchMacKey].map(hex)).toEqual(
      [0, 1, 2, 3, 4].map((i) => all.slice(i * 64, i * 64 + 64)),
    );
  });
});

describe('LT hash', () => {
  const lt = new LTHashAntiTampering();
  const a = Buffer.alloc(32, 1);
  const b = Buffer.alloc(32, 2);
  const c = Buffer.alloc(32, 3);

  it('adds and subtracts known answers', () => {
    const ab = lt.subtractThenAdd(new Uint8Array(128), [], [a, b]);
    expect(hex(ab)).toBe(
      '530d65c5e08d8d0a3accb9e7b460caecbd83baba3240092381e5c30f7184d83ab5005be5ffb6764e69de87199bb35696e25c322762752ee97a3eea10a2f6bee5975b981c2445d73080f6c9a0a3b74d506bada8b1448e1d300e636ecb4cc782deaf512e1c7d489d23904966e24f3f153d22693053f7780deb018d7158d0ab517e',
    );
    expect(hex(lt.subtractThenAdd(ab, [a], [c]))).toBe(
      '17321670b0a4da8ac80e6cc93e81e54cb1d895d9d11ec71bda825d0b70363463d2f7fb542d66914cbc880a7553d2a259c383ed933492b741b728809acdfb4c477fad8d88375eff4d1990cc8eb7812a7f45ff2d99af5b90f8b8e8908cbe36fabc297e3983b20b55e08a04f2dd8e9e5c413a318c9869558704e5cd5eb938dff10d',
    );
  });

  it('is order-free, undoes itself and leaves its input alone', () => {
    const base = new Uint8Array(128);
    expect(lt.subtractThenAdd(base, [], [a, b, c])).toEqual(lt.subtractThenAdd(base, [], [c, a, b]));
    const abc = lt.subtractThenAdd(base, [], [a, b, c]);
    expect(lt.subtractThenAdd(abc, [a, b, c], [])).toEqual(base);
    expect(base).toEqual(new Uint8Array(128));
  });
});

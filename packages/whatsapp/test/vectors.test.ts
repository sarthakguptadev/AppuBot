import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { hkdf, hkdfExtract, hmacSha256, sha512 } from '../src/signal/crypto.js';
import { calculateAgreement, clampPrivateKey, getPublicKey, xeddsaEdwardsPublicKey, xeddsaSign, xeddsaVerify } from '../src/signal/curve.js';

const hex = bytesToHex;
const bytes = hexToBytes;

describe('X25519 (RFC 7748)', () => {
  it('§5.2 vector 1', () => {
    const out = calculateAgreement(
      bytes('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c'),
      bytes('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4'),
    );
    expect(hex(out)).toBe('c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552');
  });

  it('§5.2 vector 2 (masks the top bit of u)', () => {
    const out = calculateAgreement(
      bytes('e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493'),
      bytes('4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d'),
    );
    expect(hex(out)).toBe('95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957');
  });

  it('§5.2 iterated, 1 and 1,000 iterations', () => {
    let k: Uint8Array = bytes('0900000000000000000000000000000000000000000000000000000000000000');
    let u = k;
    for (let i = 1; i <= 1000; i++) {
      const next = calculateAgreement(u, k);
      u = k;
      k = next;
      if (i === 1) expect(hex(k)).toBe('422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079');
    }
    expect(hex(k)).toBe('684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51');
  });

  it('§6.1 Diffie-Hellman', () => {
    const a = bytes('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
    const b = bytes('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
    const aPub = getPublicKey(a);
    const bPub = getPublicKey(b);
    expect(hex(aPub)).toBe('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
    expect(hex(bPub)).toBe('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
    const k = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
    expect(hex(calculateAgreement(bPub, a))).toBe(k);
    expect(hex(calculateAgreement(aPub, b))).toBe(k);
    expect(hex(calculateAgreement(Uint8Array.of(5, ...bPub), a))).toBe(k);
  });
});

describe('HKDF-SHA256 (RFC 5869)', () => {
  const cases = [
    {
      name: 'A.1',
      ikm: '0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b',
      salt: '000102030405060708090a0b0c',
      info: 'f0f1f2f3f4f5f6f7f8f9',
      length: 42,
      prk: '077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5',
      okm: '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    },
    {
      name: 'A.2',
      ikm: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f',
      salt: '606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeaf',
      info: 'b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecfd0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9eaebecedeeeff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff',
      length: 82,
      prk: '06a6b88c5853361a06104c9ceb35b45cef760014904671014a193f40c15fc244',
      okm: 'b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71cc30c58179ec3e87c14c01d5c1f3434f1d87',
    },
    {
      name: 'A.3 (empty salt and info)',
      ikm: '0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b',
      salt: '',
      info: '',
      length: 42,
      prk: '19ef24a32c717b167f33a91d6f648bdf96596776afdb6377ac434c1c293ccb04',
      okm: '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8',
    },
  ];
  for (const c of cases) {
    it(c.name, () => {
      expect(hex(hkdfExtract(bytes(c.salt), bytes(c.ikm)))).toBe(c.prk);
      expect(hex(hkdf(bytes(c.ikm), bytes(c.salt), bytes(c.info), c.length))).toBe(c.okm);
    });
  }

  it('an empty salt equals 32 zero bytes, and a shorter output is a prefix of a longer one', () => {
    const ikm = bytes('0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b');
    expect(hex(hkdf(ikm, new Uint8Array(32), '', 42))).toBe(cases[2].okm);
    expect(hex(hkdf(ikm, undefined, 'WhisperGroup', 96)).slice(0, 96)).toBe(hex(hkdf(ikm, undefined, 'WhisperGroup', 48)));
  });
});

describe('HMAC-SHA256 (RFC 4231)', () => {
  it('test case 1', () => {
    expect(hex(hmacSha256(bytes('0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b'), bytes('4869205468657265')))).toBe(
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    );
  });
  it('test case 2', () => {
    expect(
      hex(hmacSha256(bytes('4a656665'), bytes('7768617420646f2079612077616e7420666f72206e6f7468696e673f'))),
    ).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });
});

describe('Ed25519 vectors (RFC 8032 §7.1) through the XEdDSA code', () => {
  const vectors = [
    {
      name: 'TEST 1',
      secret: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
      public: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
      message: '',
      signature: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    },
    {
      name: 'TEST 2',
      secret: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
      public: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
      message: '72',
      signature: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
    },
    {
      name: 'TEST 3',
      secret: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7',
      public: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
      message: 'af82',
      signature: '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
    },
  ];

  for (const v of vectors) {
    // Each RFC public key has sign bit 0, so it is exactly the Edwards key XEdDSA uses for the
    // Montgomery form of the same scalar, and the RFC signature must verify under XEdDSA.
    const scalar = clampPrivateKey(sha512(bytes(v.secret)).slice(0, 32));
    const montgomery = getPublicKey(scalar);

    it(v.name + ': Montgomery key converts to the RFC public key', () => {
      expect(hex(xeddsaEdwardsPublicKey(montgomery))).toBe(v.public);
    });

    it(v.name + ': RFC signature verifies with XEdDSA and fails when altered', () => {
      const sig = bytes(v.signature);
      expect(xeddsaVerify(montgomery, bytes(v.message), sig)).toBe(true);
      const bad = Uint8Array.from(sig);
      bad[5] ^= 1;
      expect(xeddsaVerify(montgomery, bytes(v.message), bad)).toBe(false);
    });

    it(v.name + ': XEdDSA signature from the same scalar verifies as Ed25519', () => {
      const sig = xeddsaSign(scalar, bytes(v.message));
      expect(ed25519.verify(sig, bytes(v.message), bytes(v.public))).toBe(true);
    });
  }
});

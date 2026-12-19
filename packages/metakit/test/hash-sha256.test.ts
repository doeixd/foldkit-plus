import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from '../src/hashSha256.js'

const reference = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

describe('sha256Hex', () => {
  it('gives the FIPS 180-4 test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
  })

  // 55, 56 and 64 bytes are where the length no longer fits the last block; 119 and 120 the same a block on.
  it('agrees with Node over every length to 300 bytes and across the padding boundaries', () => {
    for (let length = 0; length <= 300; length++) {
      const text = Array.from({ length }, (_, i) => String.fromCharCode(32 + ((i * 7) % 95))).join(
        '',
      )
      expect(sha256Hex(text), `length ${length}`).toBe(reference(text))
    }
  })

  it('hashes the UTF-8 bytes of a string: two, three and four byte characters, and a long text', () => {
    for (const text of ['é', '€', '\u{1F600}', 'a\u{1F600}é€'.repeat(40), 'x'.repeat(100_003)]) {
      expect(sha256Hex(text)).toBe(reference(text))
    }
  })
})

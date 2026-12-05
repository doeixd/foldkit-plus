/**
 * The synchronous SHA-256 broken in turn:
 * `pnpm mutate packages/metakit/test/hash-sha256.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/metakit/test/hash-sha256.test.ts']
const file = '../src/hashSha256.ts'

export default [
  {
    name: 'the padding leaves no room for the length (one block short at 56 bytes)',
    edits: [
      { file, find: '(((length + 8) >>> 6) + 1) << 6', replace: '(((length + 7) >>> 6) + 1) << 6' },
    ],
    tests,
  },
  {
    name: 'the bit length is the byte length',
    edits: [{ file, find: '(length << 3) >>> 0', replace: 'length >>> 0' }],
    tests,
  },
  {
    name: 'the string is hashed as UTF-16 code units cut to a byte',
    edits: [
      {
        file,
        find: 'const bytes = encoder.encode(text)',
        replace: 'const bytes = Uint8Array.from(text, ch => ch.charCodeAt(0) & 0xff)',
      },
    ],
    tests,
  },
  {
    name: 'one round constant is wrong',
    edits: [{ file, find: '0xc67178f2,\n)', replace: '0xc67178f3,\n)' }],
    tests,
  },
  {
    name: 'the message schedule drops a term',
    edits: [
      {
        file,
        find: 'w[i] = w[i - 16]! + s0 + w[i - 7]! + s1',
        replace: 'w[i] = w[i - 16]! + s0 + s1',
      },
    ],
    tests,
  },
]

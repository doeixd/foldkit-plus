/**
 * The compiled reader against the reference where the cross-reader review of
 * 2026-12-18 found them apart, each fault restored in turn:
 * `pnpm mutate packages/metakit/test/compiled-transition-option-and-read-once.mutations.ts`.
 */
const tests = ['packages/metakit/test/compiled-transition-option-and-read-once.test.ts']
const ops = '../src/loweredOps.ts'

export default [
  {
    name: 'the arithmetic non-finite screen reads an Effect Some, not what it holds',
    edits: [
      {
        file: ops,
        find: '    const value = screened(id, operand)\n',
        replace: '    const value = operand\n',
      },
    ],
    tests,
  },
  {
    name: 'the comparison NaN screen reads an Effect Some, not what it holds',
    edits: [
      {
        file: ops,
        find: 'if (Number.isNaN(screened(id, value))) throw unordered(id)',
        replace: 'if (Number.isNaN(value)) throw unordered(id)',
      },
    ],
    tests,
  },
]

/**
 * The size limit on `src`, broken in turn. The test reads the files from disk and
 * loads none of them, so each mutation edits the test's own rule:
 *   `pnpm mutate packages/metakit/test/file-size.mutations.ts`
 */
const own = 'packages/metakit/test/file-size.test.ts'

export default [
  {
    name: 'a lower limit finds the files over it',
    edits: [
      {
        file: './file-size.test.ts',
        find: 'const LIMIT = 20_000',
        replace: 'const LIMIT = 10_000',
      },
    ],
    tests: [own],
  },
  {
    name: 'a file listed over the limit is within it',
    edits: [
      {
        file: './file-size.test.ts',
        find: 'const over: Readonly<Record<string, string>> = {}',
        replace: "const over: Readonly<Record<string, string>> = { 'hash.ts': 'listed and small' }",
      },
    ],
    tests: [own],
  },
  {
    name: 'the list excuses no file',
    edits: [{ file: './file-size.test.ts', find: '!Object.hasOwn(over, path)', replace: 'true' }],
    survives:
      'no file is over the limit now, so a list that excuses none excuses what an empty one does',
    tests: [own],
  },
]

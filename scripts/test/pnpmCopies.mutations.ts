/** The copies a pnpm lockfile installs: `pnpm mutate scripts/test/pnpmCopies.mutations.ts`. */
const file = '../pnpm-copies.mjs'
const tests = ['scripts/test/pnpmCopies.test.ts']

export default [
  {
    name: 'the versions listed under packages are counted too',
    edits: [{ file, find: "lines.indexOf('snapshots:')", replace: "lines.indexOf('packages:')" }],
    tests,
  },
  {
    name: 'a package with no dependencies is not seen',
    edits: [{ file, find: ':(?: \\{\\})?)$/', replace: ':)$/' }],
    tests,
  },
  {
    name: 'two copies are let through',
    edits: [{ file, find: 'copies.length === 1', replace: 'copies.length >= 1' }],
    tests,
  },
  {
    name: 'none is let through',
    edits: [{ file, find: 'copies.length === 1', replace: 'copies.length <= 1' }],
    tests,
  },
  {
    name: 'a long key is not seen',
    edits: [{ file, find: '(?:\\? (.+)|(', replace: '(?:\\?\\? (.+)|(' }],
    tests,
  },
  {
    name: 'a file without snapshots holds no copies',
    edits: [
      {
        file,
        find: "throw new Error('the pnpm lockfile has no snapshots')",
        replace: 'return []',
      },
    ],
    tests,
  },
]

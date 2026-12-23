/**
 * #756 mutations: a fold with a reading of its own under a kernel name is
 * accepted, keyed by its identity, and given no artifact.
 */
const tests = ['packages/metakit/test/issue756.test.ts']

const skip = (file: string, find: string, replace: string) => ({
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: 'the node key names a fold of its own by its id alone',
    ...skip('../src/nodeKey.ts', 'Option.isSome(ownerOf(rows.fold)) ?', 'false ?'),
  },
  {
    name: 'the artifact writes a fold of its own under the kernel name',
    ...skip('../src/artifactTable.ts', 'if (Option.isSome(owner)) {', 'if (false) {'),
  },
  {
    name: 'a fold of its own is recorded as a kernel fold',
    ...skip('../src/foldMade.ts', 'F => record(fold, owner)', 'F => record(fold)'),
  },
  {
    name: 'no fold has an owner',
    ...skip(
      '../src/foldMade.ts',
      'Option.fromUndefinedOr(owners.get(fold))',
      'Option.none<string>()',
    ),
  },
  {
    name: 'a recorded fold is recorded again',
    ...skip('../src/foldMade.ts', 'if (madeAs(fold) !== undefined)', 'if (false)'),
  },
]

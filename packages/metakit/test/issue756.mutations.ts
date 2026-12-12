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
    ...skip(
      '../src/nodeTree.ts',
      'record(fold, Option.some(owner))',
      'record(fold, Option.none())',
    ),
  },
  {
    name: 'no fold has an owner',
    ...skip(
      '../src/nodeTree.ts',
      '    ? (fold as Fold & { readonly [BuiltKey]: Option.Option<string> })[BuiltKey]',
      '    ? Option.none()',
    ),
  },
  {
    name: 'a recorded fold is recorded again',
    ...skip(
      '../src/nodeTree.ts',
      'Object.defineProperty(fold, BuiltKey, { value: owner })',
      'Object.defineProperty(fold, BuiltKey, { value: owner, configurable: true })',
    ),
  },
  {
    name: 'a fold inheriting from a recorded fold is recorded',
    ...skip('../src/nodeTree.ts', 'Object.hasOwn(fold, BuiltKey)', 'BuiltKey in fold'),
  },
  {
    name: 'a spread of a recorded fold carries the record',
    ...skip(
      '../src/nodeTree.ts',
      'Object.defineProperty(fold, BuiltKey, { value: owner })',
      'Object.defineProperty(fold, BuiltKey, { value: owner, enumerable: true })',
    ),
  },
]

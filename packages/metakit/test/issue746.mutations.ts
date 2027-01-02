/**
 * #746 mutations: the constructor's refusal of a fold outside the kernel, the
 * decision it asks, and the wire's fold names (what reads a node is in
 * `made-parts.mutations.ts`).
 */
const tests = ['packages/metakit/test/issue746.test.ts']

const skip = (file: string, find: string, replace: string) => ({
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: 'the Rows constructor builds a node with a fold the kernel does not have',
    ...skip('../src/nodeTree.ts', 'known(unknownFold)', 'known(() => undefined)'),
  },
  {
    name: 'the one decision knows a fold the kernel does not have',
    ...skip(
      '../src/nodeTree.ts',
      "isAuthentic('fold', fold)",
      "isAuthentic('fold', fold) || String(fold.id) === 'map'",
    ),
  },
  {
    name: 'the one decision refuses a fold the kernel has',
    ...skip(
      '../src/nodeTree.ts',
      "isAuthentic('fold', fold)",
      "isAuthentic('fold', fold) && fold.id !== 'keep'",
    ),
  },
  {
    name: 'the one decision accepts a kernel name with a reading the kernel did not build',
    ...skip('../src/nodeTree.ts', "isAuthentic('fold', fold)", 'rowsFolds.includes(fold.id)'),
  },
  {
    name: 'the refusal does not name the fold',
    ...skip('../src/nodeTree.ts', '`the fold "${id}"`', "'the fold'"),
  },
  {
    name: 'the wire names a fold of its own beside the kernel',
    ...skip(
      '../src/artifactSchema.ts',
      'const RowsFoldSchema = Schema.Literals(rowsFolds)',
      "const RowsFoldSchema = Schema.Literals([...rowsFolds, 'map'])",
    ),
  },
]

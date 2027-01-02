/**
 * What a term from outside may hold, where the caller's limits are raised:
 * `pnpm mutate packages/metakit/test/term-limits.mutations.ts`.
 */
const tests = ['packages/metakit/test/term-limits.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a literal one level too deep is decoded',
    'artifactEntry.ts',
    'Math.min(limits.maxDepth, MOST_NESTED)',
    'limits.maxDepth',
  ),
  mutation(
    'the depth a caller states is taken as it is',
    'artifactWire.ts',
    'Math.min(limits.maxDepth, MOST_NESTED)',
    'limits.maxDepth',
  ),
  mutation(
    'the encoder writes a literal no decoder takes',
    'artifactTable.ts',
    'Math.min(limits.maxDepth, MOST_NESTED)',
    'limits.maxDepth',
  ),
]

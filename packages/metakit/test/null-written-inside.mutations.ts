/**
 * Whether the checker looks for a null in every part of what is written.
 * `pnpm mutate packages/metakit/test/null-written-inside.mutations.ts`
 */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/abstract/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/null-written-inside.test.ts'],
})

export default [
  mutation(
    'a read that may be null is not tried as null',
    'refusedBranches',
    'if (absent.propagate()) out.push(absent)',
    '',
  ),
  mutation(
    'a field of a record written whole is not tried',
    'stepCheck',
    'if (mayBeRefused(fit)) breaking.push(...refusedBranches(state, field, present))',
    '',
  ),
  mutation(
    'a record in a record keeps what it found to itself',
    'stepCheck',
    'recordFits(state, info.ast, at, field, breaking)',
    'recordFits(state, info.ast, at, field, [])',
  ),
]

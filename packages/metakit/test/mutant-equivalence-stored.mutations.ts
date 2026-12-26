/**
 * Two steps called equivalent that leave different states:
 *   `pnpm mutate packages/metakit/test/mutant-equivalence-stored.mutations.ts`
 */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/mutant-equivalence-stored.test.ts'],
})

export default [
  mutation(
    'a write of a value that holds an Option goes on to the solver',
    'mutantEquivalence.ts',
    'if (Option.isSome(optionProblem)) return unknown(optionProblem.value)',
    '',
  ),
  mutation(
    'every write into a declared place is declined',
    'mutantEquivalenceGoals.ts',
    'held => !held.hasKeyedOrSet)',
    'held => held !== undefined)',
  ),
  mutation(
    'what a place holds after the writes is not compared',
    'mutantEquivalence.ts',
    'stepGoals.push(exactEq(v1, v2, isDistinctSet))',
    '',
  ),
]

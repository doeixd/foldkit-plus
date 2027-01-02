/** `pnpm mutate packages/metakit-drizzle/test/copied-absence.mutations.ts`. */
const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../../metakit/src/sqlStatements.ts', find, replace }],
  tests: ['packages/metakit-drizzle/test/copied-absence.test.ts'],
})

export default [
  change(
    'a place that may hold no value is taken to have held one',
    'fitTaking(ast, mayHoldNoValue(ast), term',
    'fitTaking(ast, false, term',
  ),
  change(
    'a copy into a place that takes no null is asked nothing of one',
    'const nullFits = storedFits(check, stored, null)',
    'const nullFits = true',
  ),
]

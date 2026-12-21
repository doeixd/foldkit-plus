/**
 * Mutations of the store of a null a child writes on a row field
 * (`ops/folds.ts`, `putField.ts`, `compileRows.ts`).
 * `pnpm mutate packages/metakit/test/each-written-null.mutations.ts`
 */
const tests = ['packages/metakit/test/each-written-null.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a patch stores a null as it is given, not as its field stores one',
    'ops/folds.ts',
    'ast => patchPlanOf(ast, [field]))',
    'ast => patchPlanOf(ast, [field]).pipe(Option.filter(() => value !== null)))',
  ),
  mutation(
    'a row stores the mark of a key left out as the value of the key',
    'putField.ts',
    '  if (kept === Absent) {\n    delete',
    '  if (false) {\n    delete',
  ),
  mutation(
    'a null a field holds no absence for refuses the patch without its place',
    'writeHoldsOf.ts',
    "absenceOf(ast).absentWrite === 'refused'",
    'false',
  ),
  mutation(
    'the compiled patch stores a null as it is given, not as its field stores one',
    'compileRows.ts',
    'patchPlanAt(rowAsts, [field])',
    'Option.none<never>()',
  ),
]

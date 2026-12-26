/** `pnpm mutate packages/metakit/test/sql-record-depth.mutations.ts`. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/sql-record-depth.test.ts'],
})

export default [
  change(
    'a nested record is asked nothing of its own place',
    'sqlStatements.ts',
    'Option.some(field.type),',
    'Option.none(),',
  ),
  change(
    'a null a condition chooses for a nested record is taken',
    'sqlStatements.ts',
    '? Result.succeed({ conditions: [lit(false)], pieces: [] })',
    '? Result.succeed(noneOwed)',
  ),
  change(
    'a migration is not asked whether it gives a struct whose columns may all be null',
    'sqlMigrationPrep.ts',
    'for (const at of structs) {',
    'for (const at of structs.slice(0, 0)) {',
  ),
  change(
    'only a nested struct is asked for',
    'sqlMigrationPrep.ts',
    'for (const at of structs) {',
    'for (const at of structs.slice(1)) {',
  ),
  change(
    'a null counts as a record',
    'sqlHeldRecord.ts',
    "Node.Lit({ value: held === 'some' })",
    'Node.Lit({ value: true })',
  ),
  change(
    'a literal is asked of Postgres as a parameter with no type',
    'sqlMigration.ts',
    "if (!Node.$is('Lit')(col.expr)) toFitParts",
    'if (true) toFitParts',
  ),
]

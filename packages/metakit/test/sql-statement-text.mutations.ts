/**
 * The pinned text of the statements and what an aggregate binds:
 * `pnpm mutate packages/metakit/test/sql-statement-text.mutations.ts`.
 */
const file = '../src/aggregatesSql.ts'
const tests = ['packages/metakit/test/sql-statement-text.test.ts']

export default [
  {
    name: 'a statement’s text changes, and its answer does not',
    edits: [
      { file, find: 'return postgres ? `${total}::INTEGER` : total', replace: 'return total' },
    ],
    tests,
  },
  {
    name: 'on SQLite an aggregate binds its value before the test of refusal written ahead of it',
    edits: [
      {
        file,
        find: ': [...statusParams, ...value.params],',
        replace: ': [...value.params, ...statusParams],',
      },
    ],
    tests,
  },
  {
    name: 'on SQLite a value written seven times is bound once',
    edits: [{ file, find: 'params: postgres ? params : each(7)', replace: 'params' }],
    tests,
  },
  {
    name: 'the lowering’s version is another',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: "export const sqlLowerPass: PassMeta = { id: 'metakit.sql.lower', version: ",
        replace: "export const sqlLowerPass: PassMeta = { id: 'metakit.sql.lower', version: 1",
      },
    ],
    survives: 'no line holds the version, so a line that changes is a statement that changed',
    tests,
  },
]

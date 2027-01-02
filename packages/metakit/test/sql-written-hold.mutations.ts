/**
 * `pnpm mutate packages/metakit/test/sql-written-hold.mutations.ts`: SQL's
 * `Written` screen judging a write by its term again, not by what the
 * writer's hold plan stores for it (`#909`), each killed on SQLite and
 * Postgres and by the agreement on every small input.
 */
const tests = [
  'packages/metakit/test/sql-written-hold.test.ts',
  'packages/metakit/test/small-agreement.test.ts',
]

export default [
  {
    name: "SQL judges a write by the term, not the hold plan's stored value",
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '  const held = stored(value)',
        replace: '  const held = value',
      },
    ],
    tests,
  },
  {
    name: 'SQL reads a key left out as a value its check must admit',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '  if (held === leftOut) return true',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'SQL holds a null read onto a place not null, whatever the write stores for it',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '  const nullFits = storedFits(check, stored, null)',
        replace: '  const nullFits = false',
      },
    ],
    tests,
  },
]

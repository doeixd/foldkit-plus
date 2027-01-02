/**
 * An exists of a row that is not there given a constant for an answer.
 * `pnpm mutate packages/remote-drizzle/test/emptyHop.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/emptyHop.test.ts']

export default [
  {
    name: 'a user who has no org passes a rule that their org has none',
    edits: [
      {
        file: '../../metakit/src/sqlRelatedRows.ts',
        find: ' THEN ${sqlBool(dialect, decided)} END)',
        replace: ' THEN ${sqlBool(dialect, decided)} ELSE ${sqlBool(dialect, !decided)} END)',
      },
    ],
    tests,
  },
]

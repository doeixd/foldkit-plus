/**
 * Mutations proving `sql-list-calendar.test.ts` catches each fix it holds
 * reverted:
 *   `pnpm mutate packages/metakit/test/sql-list-calendar.mutations.ts`
 */
const tests = ['packages/metakit/test/sql-list-calendar.test.ts']

export default [
  {
    name: "SQLite's list membership reads the row's columns inside json_each",
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'const needle = q`"__has"."needle"`',
        replace: 'const needle = value',
      },
      {
        file: '../src/sqlOperators.ts',
        find: 'FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each"',
        replace: 'FROM json_each(${list}) AS "__each"',
      },
    ],
    tests,
  },
]

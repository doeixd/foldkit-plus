/** The README's examples: `pnpm mutate packages/metakit-drizzle/test/readme.mutations.ts`. */
const file = '../src/index.ts'
const tests = ['packages/metakit-drizzle/test/readme.test.ts']

export default [
  {
    name: 'an update sets another value than the one written',
    edits: [{ file, find: 'set[key] = value', replace: 'set[key] = sql`0`' }],
    tests,
  },
  {
    name: 'an update is not held to its condition',
    edits: [{ file, find: 'return { set, where }', replace: 'return { set, where: sql`true` }' }],
    tests,
  },
  {
    name: 'a related row is read from the outer table',
    edits: [
      {
        file,
        find: 'sql`${aliasedTableColumn(column, alias)}`',
        replace: 'sql`${column}`',
      },
    ],
    tests,
  },
]

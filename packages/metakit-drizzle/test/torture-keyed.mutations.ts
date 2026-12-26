/**
 * Faults put back for the drawn keyed lists to find: a key looked up by its
 * first part alone, a key column in the database's own collation, and a patch
 * that drops the step's guard.
 * `pnpm mutate packages/metakit-drizzle/test/torture-keyed.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/torture-keyed.test.ts']
const file = '../../metakit/src/sqlKeyed.ts'

export default [
  {
    name: 'a key is looked up by its first part alone',
    edits: [
      {
        file,
        find: 'for (const [path, column] of declared.keyColumns) {',
        replace: 'for (const [path, column] of declared.keyColumns.slice(0, 1)) {',
      },
    ],
    tests,
  },
  {
    name: 'a key column takes the order of its database',
    edits: [
      {
        file,
        find: "const order = keyPart && column.kind === 'text' ? ` COLLATE \"${exact}\"` : ''",
        replace: "const order = keyPart && column.kind === 'text' ? ' COLLATE NOCASE' : ''",
      },
    ],
    tests,
  },
  {
    name: 'a patch lands whatever its guard says',
    edits: [
      {
        file,
        find: 'when: q`${match.success} AND (${guard.success})`',
        replace: 'when: match.success',
      },
    ],
    tests,
  },
]

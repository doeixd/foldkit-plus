/**
 * A delete that takes rows or clears links, judged late or told as done
 * unread: `pnpm mutate packages/remote-drizzle/test/deleteWhole.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/deleteWhole.test.ts'],
})
const server = '../src/index.ts'
const cascade = '../src/cascade.ts'

export default [
  {
    name: 'a D1 batch is taken for a miss wherever its error holds the mark',
    edits: [
      {
        file: server,
        find: "error.message.includes(`bad JSON path: '${mark}'`)",
        replace: 'error.message.includes(mark)',
      },
    ],
    tests: ['packages/remote-drizzle/test/setNull.test.ts'],
  },
  edit(
    'a cascade that comes back to the row named takes it as one of its own',
    cascade,
    'return step.binding === root\n',
    'return false\n',
  ),
  edit(
    'the row named is judged again once its links are cleared',
    server,
    '.where(isRow(idColumn(binding), id))\n          .returning({ id: idColumn(binding) }),\n      ]',
    '.where(rootWhere)\n          .returning({ id: idColumn(binding) }),\n      ]',
  ),
  edit('a D1 batch that missed runs on', server, '${isD1(database) ? fails : sql`0`}', '${sql`0`}'),
  edit(
    'the row named has its own link cleared',
    server,
    '...(owner === binding ? [sql`not ${isRow(own, id)}`] : []),',
    '',
  ),
  edit('a row that goes has its link cleared first', server, '...Option.toArray(going),', ''),
  edit(
    'a D1 batch that left a row stands',
    server,
    'if (write === undefined) return',
    'if (true) return',
  ),
  edit(
    'a delete of one statement that missed is told as done, unread',
    server,
    'const row = still[0]\n        if (row === undefined) return DeleteOutcome.Absent()',
    'const row = still[0]\n        if (row === undefined || Option.isNone(when)) return DeleteOutcome.Absent()',
  ),
  edit(
    'the rows a delete reports are not held to those it read',
    server,
    'return root.length > 0 && same(taken, removed) && same(shown, cleared)',
    'return root.length > 0',
  ),
]

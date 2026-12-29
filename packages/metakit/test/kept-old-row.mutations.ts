const tests = ['packages/metakit/test/kept-old-row.test.ts']
const file = '../src/keptIngress.ts'

export default [
  {
    name: 'removal copies the old row',
    edits: [
      {
        file,
        find: 'Removed: ({ key, at }) => removedChange(key, at),',
        replace: 'Removed: removed => ({ ...removed, row: enter(removed.row) }),',
      },
    ],
    tests,
  },
  {
    name: 'replacement copies the old row',
    edits: [
      {
        file,
        find: 'Updated: ({ key, after }) => updatedChange(key, enter(after))',
        replace:
          'Updated: updated => ({ ...updated, before: enter(updated.before), after: enter(updated.after) })',
      },
    ],
    tests,
  },
  ...(
    [
      [
        'Added: ({ key, row, at }) => addedDelta(key, enter(row), at)',
        'Added: added => ({ ...added, row: enter(added.row) })',
      ],
      [
        'Updated: ({ key, after }) => updatedChange(key, enter(after))',
        'Updated: updated => ({ ...updated, after: enter(updated.after) })',
      ],
    ] as const
  ).map(([find, replace]) => ({
    name: 'read the incoming row twice on ' + find.slice(0, find.indexOf(':')),
    edits: [{ file, find, replace }],
    tests,
  })),
]

// The kept/change soundness pass of 2026-12-12
// (docs/design/metakit/probes/soundness-kept-change-2026-12-12.md): H1, a join's change
// placed against the rows the same commit moved, and H2, a join key read as every other
// reader reads it.
const joinFile = '../src/keptJoin.ts'
const joinState = '../src/keptJoinState.ts'

const laws = 'packages/metakit/test/kept-laws.test.ts'
const row205 = 'packages/metakit/test/kept-row205.test.ts'

export default [
  {
    name: "a join walks its change only from the least new rank, not a moved row's old one",
    edits: [
      {
        file: joinFile,
        find: '    if (was !== undefined) from = Math.min(from, rankOf(working, was))\n',
        replace: '',
      },
    ],
    tests: [laws],
  },
  {
    name: 'a join gives no change for a parent only its children touched',
    edits: [
      {
        file: joinFile,
        find: '    if (pOrd === undefined) continue\n    placedParents.add(k)\n',
        replace: '    if (pOrd === undefined) continue\n',
      },
    ],
    tests: [laws],
  },
  {
    name: 'a join reads a key part held as an Option raw, not as its value',
    edits: [
      {
        file: joinState,
        find: '  const raw = readSegments(row, [field])',
        replace:
          '  const raw = (Object.hasOwn(row as object, field) ? (row as Record<string, unknown>)[field] : undefined) ?? null',
      },
    ],
    tests: [row205],
  },
]

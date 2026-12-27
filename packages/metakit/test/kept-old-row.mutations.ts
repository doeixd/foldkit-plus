const tests = ['packages/metakit/test/kept-old-row.test.ts']
export default [
  {
    name: 'a row said to have stood before is copied for every operator',
    edits: [
      {
        file: '../src/keptIngress.ts',
        find: '      return unread\n',
        replace: '      return enter\n',
      },
    ],
    tests,
  },
  {
    name: 'an operator stepped alone copies the old row',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'enteringDeltas(enteringStage(state.spec), deltas, unread)',
        replace: 'enteringDeltas(enteringStage(state.spec), deltas, enteringStage(state.spec))',
      },
    ],
    tests,
  },
  {
    name: 'a join copies the old row of a child',
    edits: [
      {
        file: '../src/keptJoin.ts',
        find: 'enteringDeltas(doors.child, childDeltas, unread)',
        replace: 'enteringDeltas(doors.child, childDeltas, doors.child)',
      },
    ],
    tests,
  },
  {
    name: 'a group folds with the row the change says stood before',
    edits: [
      {
        file: '../src/keptGroup.ts',
        find: 'Updated: ({ after }) => {',
        replace: 'Updated: ({ before: claimed, after }) => {',
      },
      {
        file: '../src/keptGroup.ts',
        find: 'updatedDelta(k, heldIn(prevB), after)',
        replace: 'updatedDelta(k, claimed, after)',
      },
    ],
    tests,
  },
  {
    name: 'a join folds with the row the change says stood before',
    edits: [
      {
        file: '../src/keptJoin.ts',
        find: 'Updated: ({ after }) => {\n        if (sync.oldOrd === undefined || sync.newOrd === undefined) return\n        childRefusals',
        replace:
          'Updated: ({ before: claimed, after }) => {\n        if (sync.oldOrd === undefined || sync.newOrd === undefined) return\n        childRefusals',
      },
      {
        file: '../src/keptJoin.ts',
        find: 'const before = rowAt(prevB, ordOf(prevB, ck)!) as Child',
        replace: 'const before = claimed',
      },
    ],
    tests,
  },
]

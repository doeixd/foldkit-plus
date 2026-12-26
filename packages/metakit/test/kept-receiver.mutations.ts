const tests = ['packages/metakit/test/kept-receiver.test.ts']
export default [
  {
    name: 'a failed receiver takes precedence over its failed input',
    edits: [
      {
        file: '../src/receiver.ts',
        find: '(Node.isRefusal(value) ? value : refusal)',
        replace: 'refusal',
      },
    ],
    tests,
  },

  {
    name: 'map recompute leaves the logical row unheld',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'mapValue(s.transform, row, outerEnv, receive)',
        replace: 'evalRowTerm(s.transform, row, outerEnv)',
      },
    ],
    tests,
  },
  {
    name: 'map initialization leaves the logical row unheld',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'mapValue(s.transform, entries[i]![1], outerEnv, receive)',
        replace: 'evalRowTerm(s.transform, entries[i]![1], outerEnv)',
      },
    ],
    tests,
  },
  {
    name: 'map addition leaves the logical row unheld',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'mapValue(state.spec.transform, row, state.outerEnv, state.receive)',
        replace: 'evalRowTerm(state.spec.transform, row, state.outerEnv)',
      },
    ],
    tests,
  },
  {
    name: 'map update leaves the logical row unheld',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'mapValue(state.spec.transform, after, state.outerEnv, state.receive)',
        replace: 'evalRowTerm(state.spec.transform, after, state.outerEnv)',
      },
    ],
    tests,
  },
  {
    name: 'a count predicate never receives a held row',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'Count: s => s.where,',
        replace: 'Count: () => undefined,',
      },
    ],
    tests,
  },
  {
    name: 'a second map loses its receiver',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'Map: s => s.transform,',
        replace: 'Map: () => undefined,',
      },
    ],
    tests,
  },
  {
    name: 'Kept.map hands no plan for its receiver',
    edits: [
      {
        file: '../src/keptMake.ts',
        find: 'receiver: mapReceiver,',
        replace: 'receiver: () => (value: unknown) => value,',
      },
    ],
    tests,
  },
  {
    name: 'a move loses its held value',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'out.push(movedDelta(k, oldRank, newRank, val))',
        replace: 'out.push(movedDelta(k, oldRank, newRank, undefined))',
      },
    ],
    tests,
  },
]

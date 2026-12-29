const tests = ['packages/metakit/test/kept-receiver.test.ts']
export default [
  {
    name: 'map recompute leaves the logical row unheld',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'storedRowOf(s.transform, row, outerEnv, receive)',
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
        find: 'storedRowOf(s.transform, entries[i]![1], outerEnv, receive)',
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
        find: 'storedRowOf(state.spec.transform, row, state.outerEnv, state.receive)',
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
        find: 'storedRowOf(state.spec.transform, after, state.outerEnv, state.receive)',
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
        find: 'receiver: mapReceiver(built),',
        replace: 'receiver: () => (value: unknown) => value,',
      },
    ],
    tests,
  },
  {
    name: 'a map reverses the emitted move',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'if (oldRank !== newRank) out.push(movedDelta(k, oldRank, newRank))',
        replace: 'if (oldRank !== newRank) out.push(movedDelta(k, newRank, oldRank))',
      },
    ],
    tests,
  },
  {
    name: 'a stage takes a Schema no view can receive',
    edits: [{ file: '../src/keptReceive.ts', find: 'compileReceiver(ast)\n', replace: '' }],
    tests: ['packages/metakit/test/collection-identity.test.ts'],
  },
]

const tests = ['packages/metakit/test/temporal-host.test.ts']

export default [
  {
    name: 'search reuses the original table and misses faults from calls through it',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: "askTable(foreign, 'Temporal')",
        replace: "askTable(prep.foreignImpls ?? foreign, 'Temporal')",
      },
    ],
    tests,
  },
  {
    name: 'an absent implementation table bypasses observation of missing calls',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: 'traverse(machine, checked, options)',
        replace: 'traverse(machine, prep.foreignImpls === undefined ? prep : checked, options)',
      },
    ],
    tests,
  },
  {
    name: 'random walks probe candidates through the unwatched table',
    edits: [
      {
        file: '../src/temporalGenerate.ts',
        find: 'foreign: checked.foreignImpls',
        replace: 'foreign: prep.foreignImpls',
      },
    ],
    tests,
  },
  {
    name: 'diagnosis tests the solver witness through the unwatched table',
    edits: [
      {
        file: '../src/temporalDiagnose.ts',
        find: 'checked.foreignImpls,',
        replace: 'prep.foreignImpls,',
      },
    ],
    tests,
  },
  {
    name: 'diagnosis searches reached nodes through the unwatched table',
    edits: [
      {
        file: '../src/temporalDiagnose.ts',
        find: 'findReachableDefectForArm(machine, tag, tr, checked, bfs)',
        replace: 'findReachableDefectForArm(machine, tag, tr, prep, bfs)',
      },
    ],
    tests,
  },
  {
    name: 'a refused step counts as admitted and hides a dead end',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: 'if (Result.isFailure(res)) {',
        replace: 'if (Result.isFailure(res)) { admittedFromNode++',
      },
    ],
    tests,
  },
]

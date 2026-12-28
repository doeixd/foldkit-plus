const tests = [
  'packages/metakit/test/kept-row-absence.test.ts',
  'packages/metakit/test/kept-laws.test.ts',
]
export default [
  {
    name: 'a map reads its row as a term does, not as a write',
    edits: [
      {
        file: '../src/keptPositions.ts',
        find: "(term.node, rowEnv(term, row, outer), 'state')",
        replace: '(term.node, rowEnv(term, row, outer))',
      },
    ],
    tests,
  },
  {
    name: "a last map has no place of its term's own",
    edits: [
      {
        file: '../src/keptReceive.ts',
        find: 'storeAt(heldPlaceOf(built))',
        replace: 'storeAt(Option.none())',
      },
    ],
    tests,
  },
  {
    name: 'a group entry goes on as the group made it',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: "op._tag === 'Group' || ",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a distinct value goes on as the projection made it',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: " || op._tag === 'Distinct'",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'each pipeline run has a reader of its own',
    edits: [
      {
        file: '../src/keptReceive.ts',
        find: '(own ??= lastRow(storeAt(heldPlaceOf(built))))',
        replace: 'lastRow(storeAt(heldPlaceOf(built)))',
      },
    ],
    tests,
  },
  {
    name: 'a row enters a view as the caller holds it',
    edits: [
      {
        file: '../src/keptIngress.ts',
        find: 'const copy = copyUnder(ast, row, undefined, state, aliases(state))',
        replace: 'const copy: unknown = row',
      },
    ],
    tests,
  },
  {
    name: 'a row that did not change is replaced in the view',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'table = setAuxAt(table, k, sync.newOrd, same ? prevRow : after)',
        replace: 'table = setAuxAt(table, k, sync.newOrd, after)',
      },
    ],
    tests,
  },
  {
    name: 'a last row keeps what nothing is there',
    edits: [
      {
        file: '../src/keptReceive.ts',
        find: 'held === Absent || held === undefined ? null : held',
        replace: 'held',
      },
    ],
    tests: ['packages/metakit/test/kept-map-census.test.ts'],
  },
]

const tests = ['packages/metakit/test/hold-overlap.test.ts']

export default [
  {
    name: 'treat unsupported overlap as an undeclared read',
    edits: [
      {
        file: '../src/pathReadOf.ts',
        find: "if (found.kind === 'unsupported' && name !== 'then') throw unresolved(name, found.detail)",
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'drop implicit null when intersecting overlapping signatures',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "if (write !== 'null') return plan",
        replace: 'if (true) return plan',
      },
    ],
    tests,
  },
  {
    name: 'create a null entry at a previously omitted key',
    edits: [
      {
        file: '../src/writeHoldRun.ts',
        find: 'kept === null && before === KeyLeftOut ? Absent : kept',
        replace: 'kept',
      },
    ],
    tests,
  },
]

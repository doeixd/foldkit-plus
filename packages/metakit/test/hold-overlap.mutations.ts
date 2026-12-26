const tests = ['packages/metakit/test/hold-overlap.test.ts']

export default [
  {
    name: 'treat unsupported overlap as an undeclared read',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: "if (fixed || name === 'then') return Option.none()",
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

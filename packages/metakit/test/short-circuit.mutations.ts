const tests = ['packages/metakit/test/short-circuit.test.ts']

export default [
  {
    name: 'andThen answers true where its left is false',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'then: right, else: false }',
        replace: 'then: right, else: true }',
      },
    ],
    tests,
  },
  {
    name: 'orElse answers false where its left is true',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'then: true, else: right }',
        replace: 'then: false, else: right }',
      },
    ],
    tests,
  },
  {
    name: 'andThen evaluates both operands, as bool.and does',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'wrap(nodeOf(when(settled(left, nulls), { then: right, else: false })))',
        replace: 'wrap(nodeOf(Bool.and(settled(left, nulls), right)))',
      },
    ],
    tests,
  },
  {
    name: 'orElse evaluates both operands, as bool.or does',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'wrap(nodeOf(when(settled(left, nulls), { then: true, else: right })))',
        replace: 'wrap(nodeOf(Bool.or(settled(left, nulls), right)))',
      },
    ],
    tests,
  },
  {
    name: 'a null left that is to stay null is counted as false',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'Null: () => wrap<unknown, boolean | null>(toNode(left)),',
        replace: 'Null: () => wrap<unknown, boolean | null>(nodeOf(Eq.is(left, true))),',
      },
    ],
    tests,
  },
  {
    name: 'a null left that is to count as false is counted as true',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'wrap<unknown, boolean | null>(nodeOf(Eq.is(left, true))),\n    True',
        replace: 'wrap<unknown, boolean | null>(nodeOf(Eq.isNot(left, false))),\n    True',
      },
    ],
    tests,
  },
  {
    name: 'a null left that is to count as true is counted as false',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'True: () => wrap<unknown, boolean | null>(nodeOf(Eq.isNot(left, false))),',
        replace: 'True: () => wrap<unknown, boolean | null>(nodeOf(Eq.is(left, true))),',
      },
    ],
    tests,
  },
]

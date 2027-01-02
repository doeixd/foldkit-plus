const tests = ['packages/metakit/test/kept-receiver-identity.test.ts']
export default [
  {
    name: 'a join reads the child fold when the hash runs',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'const folded = hashOptionalFold(join.fold, encodeOptions)',
        replace: 'const folded = Effect.suspend(() => hashOptionalFold(join.fold, encodeOptions))',
      },
    ],
    tests,
  },
  {
    name: 'the bound flag follows a later row term',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: "const term = {\n    node: dataOf(given, 'node'),\n    binder: binder === undefined ? undefined : dataOf(binder, 'value'),\n  }",
        replace: 'const term = given',
      },
    ],
    tests,
  },
  {
    name: 'the join digest trusts a copied relation',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'if (!isReceiverRelation(relation))',
        replace: 'if (false)',
      },
    ],
    tests,
  },

  {
    name: 'a mapped hash omits the receiving declaration',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: "({ _tag: 'Map', ...payload })",
        replace: "({ _tag: 'Map', transform: payload.transform })",
      },
    ],
    tests,
  },
  {
    name: 'a hash follows the replaced fold',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'const folded = hashFold(terminal, encodeOptions)',
        replace: 'const folded = Effect.suspend(() => hashFold(terminal, encodeOptions))',
      },
    ],
    tests,
  },
  {
    name: 'a hash follows the replaced filter',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'return Effect.all(ops.map((op, i) => hashOperator(op, ops[i + 1] ?? fold, options)))',
        replace:
          'return Effect.suspend(() => Effect.all(ops.map((op, i) => hashOperator(op, ops[i + 1] ?? fold, options))))',
      },
    ],
    tests,
  },
  {
    name: 'a receiver root claim executes a getter',
    edits: [
      { file: '../src/keptMakePipeline.ts', find: "dataOf(term, 'input')", replace: 'term.input' },
    ],
    tests,
  },
  {
    name: 'an aggregate loses its receiving row',
    edits: [
      {
        file: '../src/keptMakeFolds.ts',
        find: '  rowTerm(input, nodeOf(expr))',
        replace: '  rowTerm(undefined as never, nodeOf(expr))',
      },
    ],
    tests,
  },
  {
    name: 'a map reads outside its receiver snapshot',
    edits: [
      {
        file: '../src/keptIngress.ts',
        find: '        : copy',
        replace: '        : row',
      },
    ],
    tests,
  },
  {
    name: 'a sort clause reads direction during execution',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'orderBy.map(({ term, direction, nulls }) =>\n          Effect.map(hashTerm(term, options), term => ({ term, direction, nulls })),',
        replace:
          'orderBy.map(clause =>\n          Effect.map(hashTerm(clause.term, options), term => ({ term, direction:clause.direction, nulls:clause.nulls })),',
      },
    ],
    tests,
  },
  {
    name: 'a child path is mistaken for an authentic receiving root',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'path.segments.length !== 0 || path.bound !== undefined || Option.isNone(ast)',
        replace: 'Option.isNone(ast)',
      },
    ],
    tests,
  },
]

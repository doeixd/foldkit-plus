/**
 * A derived operation's definition hash and the calls that hold it, broken in
 * turn: `pnpm mutate packages/metakit/test/derived-hash.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = ['packages/metakit/test/derived-hash.test.ts']
const file = '../src/artifactCalls.ts'

export default [
  {
    name: 'the body is not in the operation hash',
    edits: [{ file, find: '      body: take(),', replace: '      body: (take(), null),' }],
    tests,
  },
  {
    name: 'the parameter interfaces are not in the operation hash',
    edits: [
      {
        file,
        find: 'Effect.map(interfaceOfAst(schema.ast, name), projected => [name, projected] as const),',
        replace: 'Effect.map(interfaceOfAst(schema.ast, name), () => [name, null] as const),',
      },
    ],
    tests,
  },
  {
    name: 'the result interface is not in the operation hash',
    edits: [
      {
        file,
        find: "result: yield* orNull(terms.result, result => interfaceOfAst(result.ast, 'the result')),",
        replace: 'result: null,',
      },
    ],
    tests,
  },
  {
    name: 'the null rule is not in the operation hash',
    edits: [
      {
        file,
        find: 'Effect.map(parts => ({ ...parts, nulls: op.nulls })),',
        replace: "Effect.map(parts => ({ ...parts, nulls: 'strict' })),",
      },
    ],
    tests,
  },
  {
    name: 'the where clauses are not in the operation hash',
    edits: [
      {
        file,
        find: '    const where = terms.where.map(take)',
        replace: '    const where = terms.where.map(take).map(() => null)',
      },
    ],
    tests,
  },
  {
    name: "a composed function's intermediate Schema checks are not in the operation hash",
    edits: [
      {
        file,
        find: "interfaceOfAst(checked.ast, 'an intermediate value'),",
        replace: 'Effect.succeed(null),',
      },
    ],
    tests,
  },
  {
    name: 'a reference is followed without the cycle check',
    edits: [{ file, find: '  if (start !== -1) {', replace: '  if (false) {' }],
    tests,
  },
  {
    name: 'a call holds no definition hash (K17)',
    edits: [
      {
        file,
        find: '  if (op.definition !== undefined) return definitionDigest(op, op.definition, chain)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "a primitive's call holds no signature hash (K38)",
    edits: [
      {
        file,
        find: '  if (op.args !== undefined) return signatureDigest(op, op.args)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an artifact carries no meaning for a call',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '              const calls = yield* readers.calls(op, chain)',
        replace: '              const calls = null',
      },
    ],
    tests,
  },
]

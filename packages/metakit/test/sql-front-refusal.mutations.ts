const front = ['packages/metakit/test/sql-front.test.ts']
const refusal = ['packages/metakit-drizzle/test/sql-refusal-node.test.ts']

export default [
  {
    name: 'the keyed assignment skips the author rewrite',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'runFront(front, body)',
        replace: 'runFront(specializingFront({ partial: { input, supplied: {} } }), body)',
      },
    ],
    tests: front,
  },
  {
    name: 'a key lookup ignores the front',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'predicate(table, key, options?.front)',
        replace: 'predicate(table, key)',
      },
    ],
    tests: front,
  },
  {
    name: 'readiness lists operations before the front',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: 'root = Front.run(target.front, root)',
        replace: 'root = expr.node',
      },
    ],
    tests: front,
  },
  {
    name: 'readiness checks the unrevised update',
    edits: [
      {
        file: '../src/sql.ts',
        find: 'updateProblem(ownTransition(transition), dialect, total, front)',
        replace: 'updateProblem(ownTransition(transition), dialect, total)',
      },
    ],
    tests: front,
  },
  {
    name: 'the aggregate lowers the original value',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: 'lowerNode(node, at)',
        replace: 'lowerNode(expr.node, at)',
      },
    ],
    tests: front,
  },
  {
    name: 'the aggregate checks the original predicate',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: 'lowerRefusal(node, at,',
        replace: 'lowerRefusal(expr.node, at,',
      },
    ],
    tests: front,
  },
  {
    name: 'a primitive refusal loses the inner call',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'if (Result.isFailure(result)) return Result.fail(atNode(result.failure, current))',
        replace: 'if (Result.isFailure(result)) return result',
      },
    ],
    tests: refusal,
  },
  {
    name: 'the renderer drops the source of a SQL piece',
    edits: [
      {
        file: '../src/sqlSource.ts',
        find: 'const located = atNode(error, site.node)',
        replace: 'const located = error',
      },
    ],
    tests: refusal,
  },
  {
    name: 'specialization reports the rewritten node',
    edits: [
      {
        file: '../src/sqlSource.ts',
        find: 'authorsNode(node, written, refused)',
        replace: 'refused',
      },
    ],
    tests: refusal,
  },
  {
    name: 'the renderer reports the annotated rule instead of the original',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'sourced(lowered.success, rule.expr.node, annotated)',
        replace: 'lowered.success',
      },
    ],
    tests: refusal,
  },
  {
    name: 'a keyed write reports the whole patch',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'as the step does`,\n        body,',
        replace: 'as the step does`,\n        node,',
      },
    ],
    tests: ['packages/metakit/test/key-sql.test.ts'],
  },
  {
    name: 'SQLite sum omits the contribution',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: "whose product fits a signed 64-bit integer',\n              contribution.node,",
        replace: "whose product fits a signed 64-bit integer',",
      },
    ],
    tests: refusal,
  },
]

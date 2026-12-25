const tests = ['packages/metakit/test/readiness-conformance.test.ts']

// queryReadiness made to answer wrongly; the generated sweep must find each.
export default [
  {
    name: 'queryReadiness calls a query ready while it still reads a parameter',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '  if (missing.length > 0) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'queryReadiness calls a residual ready without lowering it',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: "      ? Result.flatMap(\n          lowerPredicate(residual.node, { dialect: 'postgres', rowPrefix }, 'toWhere'),\n          sql => checkStructural(sql, rowsOfTerm(residual.node, rowPrefix.segments)),\n        )",
        replace: '      ? Result.succeed(undefined)',
      },
    ],
    tests,
  },
  {
    name: 'queryReadiness ignores the parameters it was given',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '  const residual = Expr.residualize(expr, partialEnv)',
        replace: '  const residual = Expr.residualize(expr, {})',
      },
    ],
    tests,
  },
]

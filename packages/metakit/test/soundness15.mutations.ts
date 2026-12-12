const tests = ['packages/metakit/test/soundness15.test.ts']

export default [
  {
    name: 'Transition.step allows a null guard to pass',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '  if (answer === true) return Option.none()',
        replace:
          '  if (answer === true || answer === null || answer === undefined) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'SQL lowerCheck treats absent optional key as failing',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: 'const isOptionalKey = SchemaAST.isOptional(prop.type)',
        replace: 'const isOptionalKey = false',
      },
    ],
    tests,
  },
  {
    name: 'Prover skips optional key nullable guard on schema rules',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: 'node: guardNullable(rule.node, childAt), message: rule.message',
        replace: 'node: rule.node, message: rule.message',
      },
    ],
    tests,
  },
  {
    name: 'Rows.sum drops safe-integer range check on integer totals',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: 'return exact <= BigInt(Number.MAX_SAFE_INTEGER) && exact >= BigInt(-Number.MAX_SAFE_INTEGER)',
        replace: 'return true',
      },
    ],
    tests,
  },
]

/**
 * The reader review of `Sql.toWhere` and `Sql.toValue` (2026-12-14), killed by
 * `sql-where-review.test.ts`:
 *   `pnpm mutate packages/metakit/test/sql-where-review.mutations.ts`
 */
const test = 'packages/metakit/test/sql-where-review.test.ts'

export default [
  {
    name: 'an integer term asks an operand twice, so a nested sum doubles per level',
    edits: [
      {
        file: '../src/ops/integerTerm.ts',
        find: '(integerOps.has(op.id) && termsAndLiterals(args)),',
        replace:
          '(integerOps.has(op.id) && args.some(isIntegerTerm) && args.every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))),',
      },
    ],
    tests: [test],
  },
  {
    name: 'a symbol in env is specialized, so toWhere throws where the front keys it',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: 'const symbol = Object.entries(env).find(([, value]) => holdsSymbol(value))',
        replace: 'const symbol = undefined as undefined | readonly [string, unknown]',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-env.test.ts'],
  },
  {
    name: 'only a symbol itself is refused, not one a list or an object holds',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: 'return Object.values(value).some(each => holdsSymbol(each, seen))',
        replace: 'return false',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-env.test.ts'],
  },
  {
    name: 'a statement binding more values than the dialect takes is lowered',
    edits: [
      { file: '../src/sqlText.ts', find: 'if (params.length > limit) {', replace: 'if (false) {' },
    ],
    tests: ['packages/metakit/test/sql-where-review-parameters.test.ts'],
  },
  {
    name: 'the dialect bound is read as the other dialect',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: 'const limit = PARAMETER_LIMIT[options.dialect]',
        replace: "const limit = PARAMETER_LIMIT['postgres']",
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-parameters.test.ts'],
  },
  {
    name: 'a long hole is spread into push, which overflows the stack at 65,535 candidates',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: 'for (const piece of hole) out.push(piece)',
        replace: 'out.push(...hole)',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-parameters.test.ts'],
  },
]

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
]

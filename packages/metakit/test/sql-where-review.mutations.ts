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
]

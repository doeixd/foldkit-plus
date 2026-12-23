/**
 * The fix of the negated-literal product (plan row 79) reverted, killed by
 * `sql-neg-literal-product.test.ts` and by row 78's SQL sweep:
 *   `pnpm mutate packages/metakit-drizzle/test/sql-neg-literal-product.mutations.ts`
 */
const test = 'packages/metakit-drizzle/test/sql-neg-literal-product.test.ts'
const sweep = 'packages/metakit-drizzle/test/sql-shapes.test.ts'
const constant = "(!Node.$is('Lit')(node) && isAlwaysInteger(node))"

export default [
  {
    name: 'a constant integer expression is no operand of integer arithmetic',
    edits: [{ file: '../../metakit/src/ops/integerTerm.ts', find: constant, replace: 'false' }],
    tests: [test],
  },
  {
    name: "a constant integer expression is no operand of integer arithmetic, in row 78's sweep",
    edits: [{ file: '../../metakit/src/ops/integerTerm.ts', find: constant, replace: 'false' }],
    tests: [sweep],
  },
]

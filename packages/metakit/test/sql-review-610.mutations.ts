/**
 * Review of #610: SQL lowering parity.
 * `pnpm mutate packages/metakit/test/sql-review-610.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/sql-bind-order.test.ts',
  'packages/metakit/test/sql-int4-neg.test.ts',
]

export default [
  {
    name: 'Postgres negates an integer operand without widening it',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'q`(CAST((- CAST(${ctx.covered ? inner : safeOperand(ctx.dialect, args[0]!, inner)} AS numeric)) AS bigint))`',
        replace: 'q`(- ${ctx.covered ? inner : safeOperand(ctx.dialect, args[0]!, inner)})`',
      },
    ],
    tests,
  },
  {
    name: 'a related aggregate binds its filter before its value',
    edits: [
      {
        file: '../src/sql.ts',
        find: `      // Value before filter: the subquery writes SELECT's value ahead of WHERE's filter,
      // and SQLite's \`?\` takes parameters in the order the text names them.
      return Result.flatMap(body(piece.value), value =>
        Result.flatMap(body(piece.where), where =>`,
        replace: `      return Result.flatMap(body(piece.where), where =>
        Result.flatMap(body(piece.value), value =>`,
      },
    ],
    tests,
  },
]

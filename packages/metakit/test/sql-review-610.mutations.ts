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
        file: '../src/sqlText.ts',
        find: `        Result.flatMap(body(piece.value), value =>
          Result.flatMap(body(piece.where), where =>`,
        replace: `        Result.flatMap(body(piece.where), where =>
          Result.flatMap(body(piece.value), value =>`,
      },
    ],
    tests,
  },
  {
    name: 'a related reduce binds its filter before its aggregate',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `      return Result.flatMap(aggregate(), agg =>
        Result.flatMap(body(piece.value), value =>
          Result.flatMap(body(piece.where), where =>`,
        replace: `      return Result.flatMap(body(piece.where), where =>
        Result.flatMap(body(piece.value), value =>
          Result.flatMap(aggregate(), agg =>`,
      },
    ],
    tests: ['packages/metakit/test/foreign.test.ts'],
  },
]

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
        find: '        ? q`(CAST((- ${widened}) AS bigint))`',
        replace: '        ? q`(- ${operand})`',
      },
    ],
    tests,
  },
  {
    name: 'a related aggregate binds its filter before its value',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `          Result.flatMap(body(piece.value), value =>
            Result.flatMap(body(piece.where), where =>`,
        replace: `          Result.flatMap(body(piece.where), where =>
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
        find: `      return Result.flatMap(
        reduceAggregate(
          piece,
          options.dialect,
          foreign,
          s => render(s, nextStack),
          t => t,
          parts => parts.join(''),
        ),
        agg =>
          Result.flatMap(body(piece.value), value =>
            Result.flatMap(body(piece.where), where =>`,
        replace: `      return Result.flatMap(body(piece.where), where =>
        Result.flatMap(body(piece.value), value =>
          Result.flatMap(
            reduceAggregate(
              piece,
              options.dialect,
              foreign,
              s => render(s, nextStack),
              t => t,
              parts => parts.join(''),
            ),
            agg =>`,
      },
    ],
    tests: ['packages/metakit/test/foreign.test.ts'],
  },
]

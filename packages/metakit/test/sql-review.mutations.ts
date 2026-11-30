/**
 * The SQL review: related sums, literal arithmetic, NaN extremes, refused
 * literals, list literals and custom operations' precedence.
 * `pnpm mutate packages/metakit/test/sql-review.mutations.ts`.
 */
const review = 'packages/metakit/test/sql-review.test.ts'
const rows = 'packages/metakit/test/sql-parity-rows.test.ts'

export default [
  {
    name: 'a related integer sum is not held to the safe range',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '`(CASE WHEN COALESCE(SUM(${whole}), 0) BETWEEN -${SAFE} AND ${SAFE} THEN ',
        replace: '`(CASE WHEN TRUE THEN ',
      },
    ],
    tests: [review, rows],
  },
  {
    name: 'a related SQLite sum is not held to finite values',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: 'past: `(CASE WHEN SUM("v") BETWEEN -${LARGEST} AND ${LARGEST} THEN SUM("v") END)`',
        replace: 'past: `SUM("v")`',
      },
    ],
    tests: [review, rows],
  },
  {
    name: 'a related Postgres sum is summed where it may overflow',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "past: `${side('>')} AND ${side('<')}`",
        replace: "past: 'TRUE'",
      },
    ],
    tests: [review, rows],
  },
  {
    name: 'a related sum of whole numbers in a finite column is not summed as integers',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: 'THEN 1 ELSE 0 END), 0) = 0`,\n      exact: exactOf(`CASE WHEN ${f}',
        replace: 'THEN 1 ELSE 1 END), 0) = 0`,\n      exact: exactOf(`CASE WHEN ${f}',
      },
      {
        file: '../src/sqlRender.ts',
        find: 'THEN 1 ELSE 0 END), 0) = 0`,\n      exact: exactOf(`CASE WHEN "v"',
        replace: 'THEN 1 ELSE 1 END), 0) = 0`,\n      exact: exactOf(`CASE WHEN "v"',
      },
    ],
    tests: [review],
  },
  {
    name: 'arithmetic over two literals is written unfolded',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: '? literal(arithmetic[operator].evaluate([left.value, right.value]))',
        replace: '? numeric(() => operator)(args, ctx)',
      },
    ],
    tests: [review],
  },
  {
    name: 'a Postgres extremum is not refused over NaN or an infinity',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: '? combineChecks(nonFiniteScreens(dialect, [[expr.node, lowered.success]]))',
        replace: '? []',
      },
    ],
    tests: [review],
  },
  {
    name: 'a refused value is bound as a literal',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: 'return Option.some(`a refused value (${value.reason}, ${value.message}) is not written as SQL`)',
        replace: 'return Option.none()',
      },
      {
        file: '../src/sqlPieces.ts',
        find: 'return Option.some(`a literal of type ${typeof value} is not a value a column holds`)',
        replace: 'return Option.none()',
      },
    ],
    tests: [review],
  },
  {
    name: 'SQLite binds a list as it is',
    edits: [{ file: '../src/sqlRender.ts', find: '? JSON.stringify(value)', replace: '? value' }],
    tests: [review],
  },
  {
    name: 'the length of a literal list is asked of SQL',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'onSome: length => literal(length),',
        replace: 'onSome: () => one(args, ctx, a => q`${arrayLength(ctx.dialect)}(${a})`),',
      },
    ],
    tests: [review],
  },
  {
    name: "a custom operation's SQL is pasted without parentheses",
    edits: [
      {
        file: '../src/operationSql.ts',
        find: "Result.map(rendered, inner => combine(['(', inner, ')']))",
        replace: 'rendered',
      },
    ],
    tests: [review],
  },
]

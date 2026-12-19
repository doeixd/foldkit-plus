const tests = ['packages/metakit/test/aggregates-sql-review-fixes.test.ts']

export default [
  {
    name: 'H1: Postgres MIN/MAX omit + 0 negative-zero normalization',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: '      postgres ? `(${fold}(${x})::DOUBLE PRECISION + 0)` : `${fold}(${x})`',
        replace: '      postgres ? `${fold}(${x})::DOUBLE PRECISION` : `${fold}(${x})`',
      },
    ],
    tests,
  },
  {
    name: 'H2: omit operand domain check in RowsSql.toSql',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: '    if (Result.isFailure(checked)) return Result.fail(locate(checked.failure))',
        replace: '    void checked',
      },
    ],
    tests,
  },
  {
    name: 'M1: SQLite Rows.sum omits safe-range guard inside SUM',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: '            : `COALESCE(SUM(CASE WHEN ${text} BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN CAST(${text} AS INTEGER) END), 0)`',
        replace: '            : `COALESCE(SUM(CAST(${text} AS INTEGER)), 0)`',
      },
      {
        file: '../src/aggregatesSql.ts',
        find: '              params: postgres ? params : each(7),',
        replace: '              params: postgres ? params : each(5),',
      },
      {
        file: '../src/aggregatesSql.ts',
        find: '              params: each(5),',
        replace: '              params: each(4),',
      },
    ],
    tests,
  },
]

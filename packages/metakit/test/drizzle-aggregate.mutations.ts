const tests = ['packages/metakit/test/drizzle-aggregate.test.ts']

export default [
  {
    name: 'the Drizzle aggregate over no related rows is null, not the identity',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'Option.some(sql`COALESCE(${agg}, ${idSql})`)',
        replace: 'Option.some(agg)',
      },
    ],
    tests,
  },
  {
    name: 'the SQL text aggregate over no related rows is null, not the identity',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: 'Option.some(`COALESCE(${agg}, ${idSql})`)',
        replace: 'Option.some(agg)',
      },
    ],
    tests,
  },
  {
    name: 'the SQL text renders the filter before the aggregate, binding its parameter first (#691)',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: '          Result.flatMap(aggregate(), agg =>\n            Result.flatMap(body(piece.where), where =>',
        replace:
          '          Result.flatMap(body(piece.where), where =>\n            Result.flatMap(aggregate(), agg =>',
      },
    ],
    tests,
  },
]

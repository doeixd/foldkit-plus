const tests = ['packages/metakit/test/drizzle-aggregate.test.ts']

export default [
  {
    name: 'the shared related aggregate over no related rows is null, not the identity',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "          Option.some(\n            join([\n              text('CASE WHEN COUNT(\"v\") = 0 THEN '),\n              idSql,\n              text(' ELSE '),\n              agg,\n              text(' END'),\n            ]),\n          ),",
        replace: '          Option.some(agg),',
      },
    ],
    tests,
  },
  {
    name: 'the SQL text renders the filter before the value, binding its parameter first (#691)',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: '          Result.flatMap(body(piece.value), value =>\n            Result.flatMap(body(piece.where), where =>',
        replace:
          '          Result.flatMap(body(piece.where), where =>\n            Result.flatMap(body(piece.value), value =>',
      },
    ],
    tests,
  },
]

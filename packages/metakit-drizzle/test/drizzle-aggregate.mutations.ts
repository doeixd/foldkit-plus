const tests = ['packages/metakit-drizzle/test/drizzle-aggregate.test.ts']

export default [
  {
    name: 'the shared related aggregate over no related rows is null, not the identity',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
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
        file: '../../metakit/src/sqlRenderer.ts',
        find: '          body(piece.value),\n          body(piece.where),\n',
        replace:
          '          ...(([where, value]) => [value, where])([body(piece.where), body(piece.value)]),\n',
      },
    ],
    tests,
  },
]

const tests = ['packages/metakit/test/arrHas.test.ts']

export default [
  {
    name: 'Postgres arr.has drops NULL guard on empty array',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: "!(Node.$is('Lit')(node) && node.value !== null && node.value !== undefined)",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'SQLite arr.has drops NULL guard',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'return q`(CASE WHEN (${list}) IS NULL OR (${value}) IS NULL THEN NULL ELSE EXISTS (SELECT 1 FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each" WHERE ${match}) END)`',
        replace:
          'return q`EXISTS (SELECT 1 FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each" WHERE ${match})`',
      },
    ],
    tests,
  },
  {
    name: 'abstract arr.has assume drops count >= 1 constraint',
    edits: [
      {
        file: '../src/abstract/ops.ts',
        find: "      state.drop('unsupported', 'arr.has')\n      const count = state.varOf(countOf(args[0]!))\n      if (Option.isSome(count)) state.zone.constrainLower(count.value, 1)\n",
        replace: "      state.drop('unsupported', 'arr.has')\n",
      },
    ],
    tests,
  },
]

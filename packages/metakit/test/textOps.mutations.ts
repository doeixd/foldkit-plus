const tests = ['packages/metakit/test/textOps.test.ts']

export default [
  {
    name: 'upperAscii uses locale toUpperCase instead of ASCII a-z only',
    edits: [
      {
        file: '../src/ops/str.ts',
        find: 'text!.replace(/[a-z]/g, letter => letter.toUpperCase())',
        replace: 'text!.toUpperCase()',
      },
    ],
    tests,
  },
  {
    name: 'SQLite endsWith drops empty-suffix guard',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'q`(CASE WHEN ${isNull(q`(${s})`)} OR ${isNull(q`(${suffix})`)} THEN NULL ELSE (length(${suffix}) = 0 OR substr(${s}, -length(${suffix}))${sqliteCollation(ctx.dialect)} = ${suffix}) END)`',
        replace: 'q`(substr(${s}, -length(${suffix}))${sqliteCollation(ctx.dialect)} = ${suffix})`',
      },
    ],
    tests,
  },
  {
    name: 'SQLite endsWith drops NULL guard',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'q`(CASE WHEN ${isNull(q`(${s})`)} OR ${isNull(q`(${suffix})`)} THEN NULL ELSE (length(${suffix}) = 0 OR substr(${s}, -length(${suffix}))${sqliteCollation(ctx.dialect)} = ${suffix}) END)`',
        replace:
          'q`(length(${suffix}) = 0 OR substr(${s}, -length(${suffix}))${sqliteCollation(ctx.dialect)} = ${suffix})`',
      },
    ],
    tests,
  },
  {
    name: 'str.upperAscii drops idempotent law',
    edits: [
      {
        file: '../src/ops/str.ts',
        find: 'letter.toUpperCase()),\n  ),\n  properties: { idempotent: true },',
        replace: 'letter.toUpperCase()),\n  ),\n  properties: {},',
      },
    ],
    tests,
  },
]

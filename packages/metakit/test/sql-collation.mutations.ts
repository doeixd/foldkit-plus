/**
 * Review of #610: a SQLite column's declared collation must not widen text
 * ordering or identity (#621).
 * `pnpm mutate packages/metakit/test/sql-collation.mutations.ts`.
 */
const tests = ['packages/metakit/test/sql-collation.test.ts']

export default [
  {
    name: 'text ordering leaves the column collation in force',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: '        : q`(${left}${sqliteCollation(ctx.dialect)} ${operator} ${right})`,',
        replace: '        : q`(${left} ${operator} ${right})`,',
      },
    ],
    tests,
  },
  {
    name: 'text equality leaves the column collation in force',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: '        const cmp = q`(${exactValue(ctx.dialect, left)}${sqliteCollation(ctx.dialect, text)} ${operator(ctx.dialect)} ${exactValue(ctx.dialect, right)})`',
        replace:
          '        const cmp = q`(${exactValue(ctx.dialect, left)} ${operator(ctx.dialect)} ${exactValue(ctx.dialect, right)})`',
      },
    ],
    tests,
  },
  {
    name: 'text membership leaves the column collation in force',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: "        const target = withSqliteBinary(ctx.dialect, needle, needleKind(args[0]!) === 'text')",
        replace: '        const target = needle',
      },
    ],
    tests,
  },
  {
    name: 'a match leaves the column collation in force',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'const target = matchTarget(ctx, on, rawTarget)',
        replace: 'const target = rawTarget',
      },
    ],
    tests,
  },
  {
    name: 'startsWith leaves the column collation in force',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: '        : q`(substr(${s}, 1, length(${prefix}))${sqliteCollation(ctx.dialect)} = ${prefix})`,',
        replace: '        : q`(substr(${s}, 1, length(${prefix})) = ${prefix})`,',
      },
    ],
    tests,
  },
]

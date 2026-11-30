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
        find: '        : q`(${left} COLLATE BINARY ${operator} ${right})`,',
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
        find: `        const cmp =
          text && ctx.dialect === 'sqlite'
            ? q\`(\${left} COLLATE BINARY \${operator(ctx.dialect)} \${right})\`
            : q\`(\${left} \${operator(ctx.dialect)} \${right})\``,
        replace: `        const cmp = q\`(\${left} \${operator(ctx.dialect)} \${right})\``,
      },
    ],
    tests,
  },
  {
    name: 'text membership leaves the column collation in force',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: `        const target =
          ctx.dialect === 'sqlite' && needleKind(args[0]!) === 'text'
            ? q\`\${needle} COLLATE BINARY\`
            : needle`,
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
        find: '        : q`(substr(${s}, 1, length(${prefix})) COLLATE BINARY = ${prefix})`,',
        replace: '        : q`(substr(${s}, 1, length(${prefix})) = ${prefix})`,',
      },
    ],
    tests,
  },
]

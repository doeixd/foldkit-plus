const tests = ['packages/metakit/test/drizzle-soundness.test.ts']

export default [
  {
    name: 'H1: toUpdate initializes set as plain {} instead of Object.create(null)',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'const set: Record<string, SQL> = Object.create(null)',
        replace: 'const set: Record<string, SQL> = {}',
      },
    ],
    tests,
  },
  {
    name: 'M1: toWhere skips holdsSymbol guard on options.env',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'const symbol = Object.entries(options.env).find(([, value]) => holdsSymbol(value))',
        replace: 'const symbol = Object.entries(options.env).find(() => false)',
      },
    ],
    tests,
  },
  {
    name: 'M2 (Drizzle): renderRows skips empty foreignKey check',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'if (fkColumns.length === 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'M2 (Sql): sqlText renderRows skips empty foreignKey check',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: 'if (fkCols.length === 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'M3: renderRows skips isTableAlias check on related.table',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'if (isTableAlias(related.table)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'L1: Drizzle renderer skips dialect parameter limit check',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'if (++paramCount > limit) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
]

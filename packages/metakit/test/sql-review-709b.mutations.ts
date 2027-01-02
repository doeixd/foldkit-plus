/**
 * The second half of #709's SQL review: one mutation per fix, each reverting
 * it. `pnpm mutate packages/metakit/test/sql-review-709b.mutations.ts`.
 */
const review = 'packages/metakit/test/sql-review-709b.test.ts'
const shapes = 'packages/metakit-drizzle/test/sql-shapes.test.ts'

export default [
  {
    name: 'a number or boolean literal is bound with no cast',
    edits: [{ file: '../src/sqlPieces.ts', find: 'castByValue(value) ? ', replace: 'false ? ' }],
    tests: [review, shapes],
  },
  {
    name: 'an integer literal is bound as SQLite binds a number, as REAL',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "Number.isInteger(value) ? ['CAST(', ' AS INTEGER)']",
        replace: "false ? ['CAST(', ' AS INTEGER)']",
      },
    ],
    tests: [review],
  },
  {
    name: 'whereId compares a null key with =',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: '            value === null || value === undefined\n',
        replace: '            false\n',
      },
    ],
    tests: [review],
  },
  {
    name: 'a write under a struct that holds null is not tested for it',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    checks.push(isNull(columnPiece(column.value)))\n',
        replace: '',
      },
    ],
    tests: [review, shapes],
  },
  {
    name: 'a write inside an Option is lowered',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'if (absenceOf(ast.value).forms.none) {',
        replace: 'if (false) {',
      },
    ],
    tests: [review],
  },
  {
    name: 'a related sum over a value that may hold a fraction is lowered',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: "if (related.fold === 'sum' && Option.exists(",
        replace: 'if (false && Option.exists(',
      },
    ],
    tests: [review],
  },
  {
    name: 'a conditional whose arms differ in kind is lowered',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'return kinds.size > 1',
        replace: 'return kinds.size > 9',
      },
    ],
    tests: [review, shapes],
  },
  {
    name: 'a match with no case is written as CASE … ELSE … END',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '          arms.length === 0\n            ? e',
        replace: '          false\n            ? e',
      },
    ],
    tests: [review],
  },
  {
    name: 'a Postgres product of doubles is formed as it is',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: '      ? postgresFloatProduct(ctx, [left[0], wl], [right[0], wr])\n',
        replace: '      ? Result.succeed(q`(${wl} * ${wr})`)\n',
      },
    ],
    tests: [review, shapes],
  },
  {
    name: 'a scaled product that rounds to one half is read as zero, without Dekker',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'WHEN ${error} > 0 THEN "__l" * "__r" ELSE 0 END',
        replace: 'ELSE 0 END',
      },
    ],
    tests: [review],
  },
  {
    name: 'a product by a small literal is formed as it is',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: '      below === 0\n        ? plain\n',
        replace: '      true\n        ? plain\n',
      },
    ],
    tests: [review, shapes],
  },
  {
    name: 'a double result of zero keeps its sign',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: '    result => q`(${result} + 0)`,\n',
        replace: '    result => result,\n',
      },
      // A number that leaves SQL is cleared once more, so the sign is kept only where neither clears it.
      {
        file: '../src/sqlBuilders.ts',
        find: "  dialect === 'sqlite' || !integer\n",
        replace: '  false\n',
      },
    ],
    tests: [review],
  },
  {
    name: 'a CHECK over a product of two doubles holds a subquery',
    edits: [
      { file: '../src/sqlBuilders.ts', find: 'return ctx.check === true', replace: 'return false' },
    ],
    tests: [review],
  },
]

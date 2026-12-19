/**
 * The SQL reader replaying the conformance corpus (W4 step A5), broken in turn:
 * `pnpm mutate packages/metakit/test/a5-sql-replay.mutations.ts`.
 */
const tests = ['packages/metakit/test/a5-sql-replay.test.ts']

export default [
  {
    name: 'Postgres lowers letters outside ASCII',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: "ctx.dialect === 'postgres' ? q`lower(${exactText(ctx.dialect, s)})` : q`lower(${s})`,",
        replace: "ctx.dialect === 'postgres' ? q`lower(${s})` : q`lower(${s})`,",
      },
    ],
    tests,
  },
  {
    name: 'a sum past the safe range is not refused',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: '    resultOutside = outsideSafe(wideArithmetic(ctx.dialect, args, left!, right!, operator))\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'SQLite trims only spaces',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: ': q`trim(${s}, char(32, 9, 10, 13))`,',
        replace: ': q`trim(${s})`,',
      },
    ],
    tests,
  },
]

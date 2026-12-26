/** `pnpm mutate packages/remote-drizzle/test/exactCursor.mutations.ts` */
const keys = '../src/keyForm.ts'
const cursor = '../src/cursor.ts'
const index = '../src/index.ts'
const tests = ['packages/remote-drizzle/test/exactCursor.test.ts']

export default [
  {
    name: 'a key is what the driver read',
    edits: [
      {
        file: cursor,
        find: 'if (Option.isSome(exact)) {',
        replace: 'if (Option.isSome(exact) && index < 0) {',
      },
    ],
    tests,
  },
  {
    name: 'a cursor is not held to its column',
    edits: [
      {
        file: cursor,
        find: 'onSome: ({ bind }) => Option.isSome(bind(value)),',
        replace: 'onSome: () => true,',
      },
    ],
    tests,
  },
  {
    name: 'a time with a zone is written in the session’s',
    edits: [{ file: keys, find: "sql`${column} at time zone 'UTC'`", replace: 'sql`${column}`' }],
    tests,
  },
  {
    name: 'a time is written in the session’s style',
    edits: [
      {
        file: keys,
        find: "replace(to_json(${at}) #>> '{}', 'T', ' ')",
        replace: 'cast(${at} as text)',
      },
    ],
    tests,
  },
  {
    name: 'a day no calendar has is let through',
    edits: [
      {
        file: keys,
        find: 'return at.getUTCMonth() === Number(month) - 1 && at.getUTCDate() === Number(day)',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'a bigint past the type is let through',
    edits: [
      {
        file: keys,
        find: 'digits(value) && BigInt.asIntN(64, BigInt(String(value))) === BigInt(String(value))',
        replace: 'digits(value)',
      },
    ],
    tests,
  },
  {
    name: 'an infinity is bound in SQLite as a value',
    edits: [
      {
        file: keys,
        find: "if (value === Infinity) return Option.some(sql.raw('9e999'))",
        replace: 'if (value === Infinity) return Option.some(sql`${value}`)',
      },
    ],
    tests,
  },
  {
    name: 'a decoded column is read through its decoder',
    edits: [
      {
        file: keys,
        find: '/Custom|Json/.test(column.columnType)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'any text is an id',
    edits: [
      { file: index, find: 'canHoldId(id, cursorId)', replace: 'canHoldId(id, cursorId) || true' },
    ],
    tests,
  },
]

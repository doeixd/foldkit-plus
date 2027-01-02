/**
 * A Postgres enum ordered under a collation (#300), broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/enumCollation.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/enumCollation.test.ts']
const cursor = '../src/cursor.ts'

export default [
  {
    name: 'an enum is collated as itself, not its labels',
    edits: [
      {
        file: cursor,
        find: "kind === 'Enum' || kind === 'Unknown'",
        replace: "kind === 'Unknown'",
      },
    ],
    tests,
  },
  {
    name: 'an enum takes no collation, and orders as declared',
    edits: [
      {
        file: cursor,
        find: "kind !== 'Value' && kind !== 'Spelled' && kind !== 'Json'",
        replace: "kind !== 'Value' && kind !== 'Spelled' && kind !== 'Json' && kind !== 'Enum'",
      },
    ],
    tests,
  },
]

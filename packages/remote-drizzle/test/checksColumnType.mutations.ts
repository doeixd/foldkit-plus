/**
 * What a text rule reads of a column that is not text, each step broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/checksColumnType.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/checksColumnType.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a column is judged as it is stored, not as the text the driver gives',
    '../src/termRead.ts',
    'Result.succeed(sql`${sql.raw(before)}${value}${sql.raw(after)}`)',
    'Result.succeed(value)',
  ),
  edit(
    'a column with no such text is judged all the same',
    '../src/termRead.ts',
    'Result.fail(`a ${column.getSQLType()} column ${why}`)',
    'Result.succeed(value)',
  ),
  edit(
    'an enum is asked about as a scalar',
    '../src/termRead.ts',
    "column.columnType.startsWith('PgEnum')",
    'false',
  ),
  edit(
    'a rule reads the column and not its text',
    '../src/checks.ts',
    'const read = numeric ? of : Result.getOrElse(asText, () => of)',
    'const read = of',
  ),
  edit(
    'a list of literals reads the column and not its text',
    '../src/checks.ts',
    'sql`(${text} collate "C") in (${list})`',
    'sql`(${of} collate "C") in (${list})`',
  ),
]

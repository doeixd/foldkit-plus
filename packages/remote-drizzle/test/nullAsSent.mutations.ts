/**
 * A JSON null taken for a value, one reader at a time:
 * `pnpm mutate packages/remote-drizzle/test/nullAsSent.mutations.ts`.
 */
const own = 'packages/remote-drizzle/test/nullAsSent.test.ts'
const guarded = 'packages/guard/test/nullInJson.test.ts'
const edit = (name: string, file: string, find: string, replace: string, tests = [own]) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  edit(
    'the row’s own null test asks the column',
    'render',
    '${nullAsSent(column, read)} is null',
    '${read} is null',
    [own, guarded],
  ),
  edit(
    'a term reads a JSON column as it is stored',
    'termRead',
    `      columnKind(column) === 'Json'
        ? TermRead.Sent`,
    `      false
        ? TermRead.Sent`,
    [own, guarded],
  ),
  edit(
    'a custom type declared jsonb is taken for another',
    'columnKind',
    'json.test(type)',
    "column.columnType.startsWith('PgJson')",
  ),
  edit(
    'SQLite’s JSON null is known only unspaced',
    'nullAsSent',
    'trim(cast(${read} as text), char(9, 10, 13, 32))',
    'cast(${read} as text)',
  ),
  edit(
    'SQLite’s blob is compared as bytes',
    'nullAsSent',
    'trim(cast(${read} as text), char(9, 10, 13, 32))',
    '${read}',
  ),
  edit(
    'the text "null" is taken for nothing',
    'nullAsSent',
    "char(9, 10, 13, 32)) <> 'null'",
    `char(9, 10, 13, 32)) not in ('null', '"null"')`,
  ),
]

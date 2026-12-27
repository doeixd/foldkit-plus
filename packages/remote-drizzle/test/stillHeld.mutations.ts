/**
 * What a write is held to its row by, one part at a time:
 * `pnpm mutate packages/remote-drizzle/test/stillHeld.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/stillHeld.test.ts'],
})
const compile = '../src/compile.ts'
const index = '../src/index.ts'
const keyForm = '../src/keyForm.ts'

export default [
  edit(
    'Postgres text is held under its column’s collation',
    keyForm,
    'sql`(cast(${column} as text) collate "C")`',
    'sql`cast(${column} as text)`',
  ),
  edit(
    'SQLite text is held under its column’s collation',
    keyForm,
    "sql`(case when typeof(${column}) = 'text' then 't' || ${column} else quote(${column}) end)`",
    'sql`${column}`',
  ),
  edit(
    'a null is held by an equality',
    keyForm,
    'was === null ? sql`${storedText(column)} is null` : sql`${storedText(column)} = ${was}`',
    'sql`${storedText(column)} = ${was}`',
  ),
  edit(
    'an expected null is asked by an equality',
    compile,
    'if (value === null) return sql`${column} is null`\n  const read',
    'if (value === undefined) return sql`${column} is null`\n  const read',
  ),
  edit(
    'expected JSON is asked by SQLite’s own equality',
    keyForm,
    "column.columnType === 'SQLiteTextJson' || ",
    '',
  ),
  edit(
    'expected JSON kept as bytes is asked by SQLite’s own equality',
    keyForm,
    " || column.columnType === 'SQLiteBlobJson'",
    '',
  ),
  edit(
    'expected JSON is asked by Postgres’s own equality',
    keyForm,
    '/^(?:jsonb?|point',
    '/^(?:point',
  ),
  edit('an expected point is asked by an equality', keyForm, '|point|', '|'),
  edit(
    'an expected value compared as read is any value',
    index,
    'StoredRow.same(read[field], revision),',
    'StoredRow.same(read[field], read[field]),',
  ),
  edit(
    'a row judged by what it held is written whatever it holds now',
    index,
    'isExpected ? stillStores(column, rows[0]?.[STORED_ALIAS]) : sql`false`',
    'isExpected ? undefined : sql`false`',
  ),
  edit(
    'expected text is compared under its column’s collation',
    compile,
    "typeof value === 'string'\n        ? collatedColumn(column, Collation.binary, sent)",
    "typeof value === 'bigint'\n        ? collatedColumn(column, Collation.binary, sent)",
  ),
  edit(
    'a delete compares the column with the expected value as it is',
    index,
    'isSentAs(binding, field, revision)',
    'eq(column, revision)',
  ),
]

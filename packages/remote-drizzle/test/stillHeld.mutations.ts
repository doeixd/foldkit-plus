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
    index,
    'was === null ? sql`${text} is null` : sql`${text} = ${was}`',
    'sql`${text} = ${was}`',
  ),
  edit(
    'an expected null is asked by an equality',
    compile,
    "  const column = columnFor(target, key, 'a value expected')\n  if (value === null)",
    "  const column = columnFor(target, key, 'a value expected')\n  if (value === undefined)",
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

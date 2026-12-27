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
    'if (value === null) return sql`${column} is null`\n  const read',
    'if (value === undefined) return sql`${column} is null`\n  const read',
  ),
  edit(
    'expected JSON is asked by the column’s own equality',
    compile,
    'if (jsonColumns.has(column.columnType)) return holdsJson(column, value)\n',
    '',
  ),
  edit(
    'an absent value is no JSON null on Postgres',
    compile,
    "const held = sql`coalesce(cast(${column} as text), 'null')`",
    'const held = sql`cast(${column} as text)`',
  ),
  edit(
    'an absent value is no JSON null on SQLite',
    compile,
    "jsonParts(sql`coalesce(cast(${column} as text), 'null')`)",
    'jsonParts(sql`cast(${column} as text)`)',
  ),
  edit(
    'JSON kept as bytes is read as it lies',
    compile,
    "jsonParts(sql`coalesce(cast(${column} as text), 'null')`)",
    "jsonParts(sql`coalesce(${column}, 'null')`)",
  ),
  edit(
    'a whole number written with a point is another',
    compile,
    "replace(type, 'real', 'integer')",
    'type',
  ),
  edit(
    'a JSON list that holds the expected one is it',
    compile,
    'not exists (${held} except ${asked}) and ',
    '',
  ),
  edit(
    'a JSON list that the expected one holds is it',
    compile,
    ' and not exists (${asked} except ${held})',
    '',
  ),
  edit(
    'a NUL held in JSON is asked of jsonb',
    compile,
    'when position(${NUL} in ${held}) > 0 then',
    'when position(${NUL + NUL} in ${held}) > 0 then',
  ),
  edit(
    'a column Postgres has no equality for is expected',
    index,
    '{ onNone: () => [], onSome: refused => [refused] }',
    '{ onNone: () => [], onSome: () => [] }',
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

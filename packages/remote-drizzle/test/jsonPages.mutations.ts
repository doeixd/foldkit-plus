/**
 * A JSON null taken for a value where a page is ordered or goes on, one place at a time:
 * `pnpm mutate packages/remote-drizzle/test/jsonPages.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/remote-drizzle/test/jsonPages.test.ts'],
})

export default [
  edit(
    'a page is ordered and goes on by the column as it is stored',
    'cursor',
    'is(key, Column) ? nullAsSent(key, key) : key',
    'key',
  ),
  edit(
    'a cursor at nothing asks for SQL’s null alone',
    'cursor',
    'if (value === null) return isNull(readOf(term))',
    'if (value === null) return isNull(term.key)',
  ),
  edit(
    'the rows after a value leave out a JSON null',
    'cursor',
    'or(beyond, isNull(readOf(term)))',
    'or(beyond, isNull(term.key))',
  ),
  edit(
    'the rows before nothing take in a JSON null',
    'cursor',
    'sql`false` : isNotNull(readOf(term))',
    'sql`false` : isNotNull(term.key)',
  ),
  edit(
    'a column declared not null is taken to hold no JSON null',
    'cursor',
    "key.notNull && columnKind(key) !== 'Json'",
    'key.notNull',
  ),
  edit(
    'a cursor carries a JSON null as its text',
    'keyForm',
    'sql`${nullAsSent(column, column)}`',
    'sql`${column}`',
  ),
]

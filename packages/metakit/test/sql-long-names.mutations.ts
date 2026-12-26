/** `pnpm mutate packages/metakit/test/sql-long-names.mutations.ts`. */
const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/sqlIdent.ts', find, replace }],
  tests: ['packages/metakit/test/sql-long-names.test.ts'],
})

export default [
  change('a Postgres name is whole', ': cutAsPostgres(name)', ': name'),
  change(
    'a name is cut by its characters',
    'bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4',
    'bytes += 1',
  ),
  change(
    'a quoted column is known whole',
    'JSON.stringify(cutAsPostgres(',
    'JSON.stringify(String(',
  ),
  change('a character is cut in two', 'end += char.length', 'end += 1'),
  change(
    'Postgres keeps 64 bytes',
    'const POSTGRES_NAME_BYTES = 63',
    'const POSTGRES_NAME_BYTES = 64',
  ),
]

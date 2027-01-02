/**
 * A target deleted while the write that links to it runs, each piece broken:
 * `pnpm mutate packages/remote-drizzle/test/linkGone.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/linkGone.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/linkGone.test.ts'],
})

export default [
  edit('the column a constraint holds is not asked', 'and a.attname = ${column.name}', ''),
  edit('nor the table it is of', 'c.conrelid = ${regclass(table)} and ', ''),
  edit('nor the table it leads to', ' and c.confrelid = ${regclass(target)}', ''),
  edit(
    'a constraint on the column beside another is taken for the link’s',
    'c.conkey = array[(select a.attnum from',
    'c.conkey @> array[(select a.attnum from',
  ),
  edit('any failure is a foreign key’s', 'KEY_FAILED.has(String(at.code))', 'true'),
  edit('a key that restricts is no foreign key', "['23503', '23001']", "['23503']"),
  edit('postgres is not read', "?? said['constraint_name']", ''),
  edit(
    'a refusal is reported',
    'Effect.provideService(Diagnostics.Reporter, held.report)',
    'each => each',
  ),
  edit(
    'a failure is not reported',
    'for (const said of held.reported) yield* Diagnostics.report(said)',
    '',
  ),
  edit(
    'an open transaction is not kept',
    'isPostgresTransaction(database)\n',
    'false as boolean\n',
  ),
  edit(
    'a rule’s refusal tells a row gone from one out of reach',
    'refusal: Option.getOrElse(rule, () => goneRefusal(id, key))',
    'refusal: goneRefusal(id, key)',
    '../src/index.ts',
  ),
]

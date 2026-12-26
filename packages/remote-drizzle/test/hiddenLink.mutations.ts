/**
 * A query reading a link to a hidden row as set, wherever a body reads one:
 * `pnpm mutate packages/remote-drizzle/test/hiddenLink.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/hiddenLink.test.ts'],
})

export default [
  edit(
    'a link of the row listed is read as stored',
    '../src/render.ts',
    'sql`${readAs(target, field, query)}`',
    'sql`${columnFor(target, field, query)}`',
  ),
  edit(
    'a link of a row an exists asks of is read as stored',
    '../src/render.ts',
    'sql`${readAs(each, segments[0]!, frame.query)}`',
    'sql`${columnFor(each, segments[0]!, frame.query)}`',
  ),
  edit(
    'an order of a link under a collation is of what is stored',
    '../src/render.ts',
    'const { column, read } = memberOf(first)!',
    'const { column } = memberOf(first)!\n  const read = column',
  ),
  edit(
    'a link into its own table is asked of the row around it',
    '../src/target.ts',
    'const { at, rows } = opened(target, to, Option.some(rule))',
    'const at = to\n      const rows = sql`(select * from ${to.table} where ${rule}) as linked`',
  ),
  edit(
    'an equality of a link is asked of no column an index serves',
    '../src/compile.ts',
    'return hidden ? [node] : []',
    'return []',
  ),
  edit(
    'a link not equal is asked of the column too',
    '../src/compile.ts',
    "if (node.op.id === 'bool.and')",
    "if (node.op.id === 'bool.and' || node.op.id === 'bool.or')",
  ),
  edit(
    'a link asked to be null is asked of the column too',
    '../src/compile.ts',
    "node.op.id !== 'eq.equals' && node.op.id !== 'eq.among'",
    "!['eq.equals', 'eq.among', 'null.isNull'].includes(node.op.id)",
  ),
  edit(
    'a link whose table is not given is read as stored',
    '../src/target.ts',
    '  if (to === undefined)\n    throw',
    '  if (to === undefined) return column\n  if (to === undefined)\n    throw',
  ),
]

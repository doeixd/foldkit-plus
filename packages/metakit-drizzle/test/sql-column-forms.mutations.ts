/**
 * Mutations restoring each fault of #855 and #856 (the column forms SQL
 * assumed, `-0` on SQLite, the parameters read whole, a Boolean's CHECK and
 * `Eq.is` of a struct): `pnpm mutate packages/metakit-drizzle/test/sql-column-forms.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/sql-column-forms.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H2: a Postgres position counts from 1, not the array lower bound',
    '../../metakit/src/sqlElementAt.ts',
    'q`(${column})[array_lower(${column}, 1) + ${String(at)}]`',
    'q`(${column})[${String(at + 1)}]`',
  ),
  edit(
    'H1: a bound text value is not pinned on Postgres',
    '../../metakit/src/sqlExact.ts',
    "  if (dialect !== 'postgres') return sql",
    '  if (true) return sql',
  ),
  edit(
    'H1: an equality is written pinned alone, which no index of the column’s collation serves',
    '../../metakit/src/sqlExact.ts',
    '  pinned.length === plain.length ? plain : q`(${plain} AND ${pinned})`',
    '  pinned',
  ),
  edit(
    'H1: strpos reads the column collation on Postgres',
    '../../metakit/src/sqlOperators.ts',
    "(${exactText(ctx.dialect, s, ctx.dialect === 'postgres')}, ${sub})",
    '(${s}, ${sub})',
  ),
  edit(
    'H1: startsWith compares LEFT by the column collation on Postgres',
    '../../metakit/src/sqlOperators.ts',
    'q`(LEFT(${s}, char_length(${prefix}))${exactCollation(ctx.dialect)} = ${prefix})`',
    'q`(LEFT(${s}, char_length(${prefix})) = ${prefix})`',
  ),
  edit(
    'H1: Drizzle reads a char(n), citext or collated column',
    '../../metakit/src/sqlColumns.ts',
    'inexactText.test(type.sql)',
    'false',
  ),
  edit(
    'H1: Drizzle reads a citext column',
    '../../metakit/src/sqlColumns.ts',
    '|bpchar\\b|citext\\b)|',
    '|bpchar\\b)|',
  ),
  edit(
    "H1: Drizzle joins on a relation's char(n) key",
    '../../metakit/src/sqlRenderer.ts',
    '          Result.map(column.read?.exact(column.read.name) ?? Result.void, () => column),',
    '          Result.succeed(column),',
  ),
  edit(
    'M1: SQLite normalizes -0 only where Postgres would',
    '../../metakit/src/sqlBuilders.ts',
    "  dialect === 'sqlite' || !integer",
    '  !integer',
  ),
  edit(
    'M1: Sql.toValue on SQLite leaves -0 alone',
    '../../metakit/src/sqlPipeline.ts',
    "      if (observe !== 'value') return Result.succeed(sql)",
    "      if (observe !== 'value' || dialect !== 'postgres') return Result.succeed(sql)",
  ),
  edit(
    'M2: the whole of env is walked, not only what the term reads',
    '../../metakit/src/sqlParameters.ts',
    '  for (const segments of readsOf(node)) {',
    "  if (Option.isNone(copied(env))) return Result.fail('the whole env holds a symbol')\n  for (const segments of readsOf(node)) {",
  ),
  edit(
    'M2: a value two reads pass through is read again',
    '../../metakit/src/sqlParameters.ts',
    '    if (!known.has(segment)) known.set(segment, Reflect.get(from, segment))',
    '    known.set(segment, Reflect.get(from, segment))',
  ),
  edit(
    'L1: a Boolean column is not checked to hold true or false',
    '../../metakit/src/sqlCheckExact.ts',
    '      member => isLiteralMember(member) || SchemaAST.isBoolean(member),',
    '      isLiteralMember,',
  ),
  edit(
    'L2: an unreadable operand is refused for its kind, not its own reason',
    '../../metakit/src/sqlOperators.ts',
    '        for (const arg of checked.args) {\n          const read = ctx.lower(arg)\n          if (Result.isFailure(read)) return Result.fail(read.failure)\n        }\n',
    '',
  ),
]

/**
 * A column read as another value than the one sent, one term at a time:
 * `pnpm mutate packages/remote-drizzle/test/columnUse.mutations.ts`.
 */
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = [
    'packages/remote-drizzle/test/columnUse.test.ts',
    'packages/remote-drizzle/test/termRead.test.ts',
  ],
) => ({ name, edits: [{ file, find, replace }], tests })
const termRead = '../src/termRead.ts'

export default [
  edit(
    'an equality within an exists leaves out the collation text is compared under',
    '../src/render.ts',
    '() => render(comparison!, frame, each),',
    '() => sql`(${sentOf(target, key, read, frame.query)} = ${valueSql(asked, frame)})`,',
  ),
  edit(
    'a whole number in a double precision is compared as a sum reads it',
    '../src/rewrites.ts',
    'Option.exists(ownFieldKey(arg), itself)',
    'false',
  ),
  edit(
    'a column whose comparison is another is compared as it is',
    termRead,
    "sentAs(column, given), 'compare')._tag === 'Holds'",
    "sentAs(column, given), 'compare')._tag !== 'Unknown'",
  ),
  edit(
    'the first day of the year 10000 is written as JavaScript writes it',
    termRead,
    '    const said = postgresMoment(ms)\n',
    '    const said = new Date(ms).toISOString()\n',
  ),
  edit(
    'a date is compared as it is stored',
    termRead,
    'TermRead.Sent({ of: read => isoText(column, read) })',
    'TermRead.Column()',
  ),
  edit(
    'a date sent as no text is let through',
    termRead,
    ': refusedDate\n',
    ': TermRead.Column()\n',
  ),
  edit(
    'an instant sent as text of the session is let through',
    termRead,
    '  if (isZoned(column) && isSentAsText(sent)) return refusedZoned\n',
    '',
  ),
  edit(
    'a column no term reads as sent is let through',
    termRead,
    "if (fit._tag === 'Misfit')",
    'if (false)',
  ),
  edit(
    'a value between two milliseconds is not equal to the one sent',
    termRead,
    '(${column} >= ${from} and ${column} < ${end})',
    '${column} = ${from}',
  ),
  edit(
    'a value sent as the bound is after it',
    termRead,
    'onSome: end => sql`${column} >= ${end}`',
    'onSome: () => sql`${column} > ${from}`',
  ),
  edit(
    'a value sent as the bound is not up to it',
    termRead,
    'onSome: end => sql`${column} < ${end}`',
    'onSome: () => sql`${column} <= ${from}`',
  ),
  edit(
    'an enum is compared by its declaration',
    termRead,
    "() => symbol === '=' || columnKind(column) !== 'Enum'",
    '() => true',
  ),
  edit(
    'seconds are read as milliseconds',
    termRead,
    "'mode' in column && column.mode === 'timestamp_ms'",
    "'mode' in column",
  ),
  edit(
    'text sent is stored in a column of dates',
    termRead,
    'givesDate(column) ? new Date(value) : value',
    'givesDate(column) ? value : value',
  ),
  edit(
    'a text computed is stored as it is sent',
    termRead,
    'if (readsNumber(column, given) ||',
    'if (true ||',
  ),
  edit(
    'a rule is not asked what its columns give',
    '../src/compile.ts',
    '    for (const key of keysRead(Path.nodeOf(each))) checkTerm(target, key, `query "${rule}"`)\n',
    '',
  ),
  edit(
    'a body reads its input decoded',
    '../src/index.ts',
    'compileWhere(body, target, stored, descriptor.name)',
    'compileWhere(body, target, input as Readonly<Record<string, unknown>>, descriptor.name)',
  ),
]

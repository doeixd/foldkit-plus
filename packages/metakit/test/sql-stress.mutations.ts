/**
 * Mutations of the SQL lowering the stress suite must kill, so its agreement
 * is not an agreement over nothing:
 * `pnpm mutate packages/metakit/test/sql-stress.mutations.ts`.
 */
const whereValue = 'packages/metakit-drizzle/test/sql-stress-where-value.test.ts'
const check = 'packages/metakit-drizzle/test/sql-stress-check.test.ts'
const limits = 'packages/metakit-drizzle/test/sql-stress-limits.test.ts'
const update = 'packages/metakit-drizzle/test/sql-stress-update.test.ts'
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace }], tests })

export default [
  edit(
    'text compares by the column collation (NOCASE, RTRIM, ICU), not by code point',
    '../src/sqlExact.ts',
    `  dialect === 'sqlite' ? ' COLLATE BINARY' : ' COLLATE "C"'`,
    `  dialect === 'sqlite' ? '' : ''`,
    [whereValue],
  ),
  edit(
    'a Postgres position counts from 1, not the array lower bound',
    '../src/sqlElementAt.ts',
    'q`(${column})[array_lower(${column}, 1) + ${String(at)}]`',
    'q`(${column})[${String(at + 1)}]`',
    [whereValue],
  ),
  edit(
    'a number read as a value keeps -0',
    '../src/sqlBuilders.ts',
    '    return Result.succeed(mayBeNegativeZero(dialect, isAlwaysInteger(node)) ? q`(${sql} + 0)` : sql)',
    '    return Result.succeed(sql)',
    [whereValue],
  ),
  edit(
    'trim takes only the space',
    '../src/sqlOperators.ts',
    '? q`btrim(${s}, chr(32) || chr(9) || chr(10) || chr(13))`',
    '? q`btrim(${s})`',
    [whereValue],
  ),
  edit(
    'a NUL in SQLite text is not screened',
    '../src/sqlBuilders.ts',
    '      checks.push([`nul:${Node.termKey(node)}`, q`instr(${sql}, char(0)) > 0`])',
    '      checks.length += 0',
    [whereValue],
  ),
  edit(
    "an Int's CHECK states no integer",
    '../src/sqlCheckExact.ts',
    'q`(${value} = ROUND(${value}) AND ${value} BETWEEN -${SAFE} AND ${SAFE})`',
    'q`(${value} BETWEEN -${SAFE} AND ${SAFE})`',
    [check],
  ),
  edit(
    'a statement past the binding limit is not refused',
    '../src/sqlBinding.ts',
    'return count > limit',
    'return count > limit + 2',
    [limits],
  ),
  edit(
    'an UPDATE writes a row whose step refuses',
    '../src/sqlStatements.ts',
    '  refused.length === 0\n    ? when\n    : q`(${when}) AND NOT COALESCE((${refused}), ${sqlBool(dialect, false)})`',
    '  when',
    [update],
  ),
  edit(
    'a total skips a row whose contribution refuses',
    '../src/aggregatesSql.ts',
    '          ? `MAX(CASE WHEN ${r.text} THEN 1 ELSE 0 END)`',
    '          ? `MAX(CASE WHEN ${r.text} THEN 0 ELSE 0 END)`',
    [update],
  ),
  edit(
    'a term deeper than SQL lowers is lowered, and exhausts the stack (SS-L2)',
    '../src/sqlDepth.ts',
    '  return depth > MAX_TERM_DEPTH',
    '  return depth > MAX_TERM_DEPTH * 100',
    [limits],
  ),
  edit(
    'a statement nested deeper than the dialect parses is handed to the database (SS-L1)',
    '../src/sqlDepth.ts',
    '  return depth > MAX_NESTING[dialect]',
    '  return depth > MAX_NESTING[dialect] * 100',
    [limits],
  ),
  edit(
    'each level copies the pieces of the term it wraps, so a deep sum lowers in quadratic time (SS-L3)',
    '../src/sqlPieces.ts',
    '    else if (hole !== undefined) parts.push(hole)',
    '    else if (hole !== undefined) for (const piece of pieces(hole)) parts.push(piece)',
    [limits],
  ),
  edit(
    'lowered SQL counts a part once, not the pieces it writes, so a chain of squares is not refused (#865)',
    '../src/sqlRope.ts',
    '      weight += each.weight',
    '      weight += 1',
    [limits],
  ),
  edit(
    'a term is lowered whatever its SQL writes, so a chain of squares grows exponentially (#865)',
    '../src/sqlLowering.ts',
    '    return Option.match(weightRefusal(result.success), {',
    '    return Option.match(Option.none(), {',
    [limits],
  ),
  edit(
    'Drizzle reads a Postgres uuid or enum column as the column compares (SS-K1..K3)',
    '../src/sqlRenderer.ts',
    'onSome: ({ before, after }) =>\n            writer.join([writer.text(before), column, writer.text(after)]),',
    'onSome: () => column,',
    ['packages/metakit-drizzle/test/sql-stress-columns.test.ts'],
  ),
  edit(
    'a Postgres join compares two text keys under neither collation (SS-J1)',
    '../src/sqlExact.ts',
    `text ? ' COLLATE "default"' : ''`,
    `text ? '' : ''`,
    ['packages/metakit-drizzle/test/sql-stress-columns.test.ts'],
  ),
  edit(
    'a text element read out of a SQLite list keeps a lone surrogate as three bytes (SS-V1)',
    '../src/sqlElementAt.ts',
    'const text = positions.some(mayHoldLoneSurrogate)',
    'const text = positions.some(mayHoldLoneSurrogate) && at < 0',
    [whereValue, 'packages/metakit/test/sql-element-at.test.ts'],
  ),
  edit(
    'a struct that may hold no value is not held all null or present (SS-C1)',
    '../src/sqlStoredForm.ts',
    'if (info.declaresAbsence && witnesses.length > 0 && all.length > 1) {',
    'if (info.declaresAbsence && witnesses.length > 0 && all.length > 100) {',
    [check],
  ),
  edit(
    "a SQLite number or text column's CHECK states no kind (SS-C2)",
    '../src/sqlStoredForm.ts',
    "SchemaAST.isNumber(ast) ? ['integer', 'real'] : SchemaAST.isString(ast) ? ['text'] : []",
    '[]',
    [check],
  ),
  edit(
    'a value stored in a form only its decode reads is not named as left out (SS-C3)',
    '../src/sqlStoredForm.ts',
    '    if (info.present.some(decodedOnRead)) {',
    '    if (info.present.some(decodedOnRead) && at.length > 100) {',
    [check],
  ),
]

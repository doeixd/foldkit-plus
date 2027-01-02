/**
 * Mutations for the fifth SQL soundness pass (`docs/design/metakit/probes/soundness-sql5-2026-12-06.md`, H1 to H8).
 * The checks sit behind branded results (`checkArgDomain`, `checkOperandKinds`, `sameKind`), so an
 * operand-domain skip is a mutation of the check, not of a call site.
 *
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql5.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/soundness-sql5.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H1: Eq.among with only null candidates compares its needle with nothing',
    '../../metakit/src/sqlOperandKinds.ts',
    "return id === 'eq.in' || candidates.length > 0 ? [named(args[0]!)] : []",
    "return id === 'eq.in' ? [named(args[0]!)] : []",
  ),
  edit(
    'H2: a Match with no case takes any subject',
    '../../metakit/src/sqlOperandKinds.ts',
    '  const fail = (got: string) =>',
    "  if (operator === 'match') return Result.succeed(checkedNode(arg))\n  const fail = (got: string) =>",
  ),
  edit(
    'H3: an allowNull guard on a literal target is lowered as IS NULL on a bare parameter',
    '../../metakit/src/sqlLowering.ts',
    'if (targetNode.value !== null && targetNode.value !== undefined) {',
    'if (false) {',
  ),
  edit(
    'H4: a Postgres array literal argument of a foreign call is left untyped',
    '../../metakit/src/sqlPieces.ts',
    "? Piece.Value({ value: piece.value, cast: 'operand' })\n                : Piece.Value({ value: piece.value })",
    '? Piece.Value({ value: piece.value })\n                : Piece.Value({ value: piece.value })',
  ),
  edit(
    'H5: a number a foreign call returns is not screened on Postgres',
    '../../metakit/src/sqlBuilders.ts',
    "q`(NULLIF(NULLIF(NULLIF(${sql}, 'NaN'::float8), 'Infinity'::float8), '-Infinity'::float8) + 0)`",
    'sql',
  ),
  edit(
    'H5: a number a foreign call returns is not screened on SQLite',
    '../../metakit/src/sqlBuilders.ts',
    'q`NULLIF(NULLIF(${sql}, 9e999), -9e999)`',
    'sql',
  ),
  edit(
    'H5: text a foreign call returns is not screened for NUL on SQLite',
    '../../metakit/src/sqlBuilders.ts',
    'return q`(SELECT CASE WHEN instr("__v", char(0)) > 0 THEN NULL ELSE "__v" END FROM (SELECT ${sql} AS "__v"))`',
    'return sql',
  ),
  edit(
    'H6: a foreign call takes its argument with a -0.0 as it is',
    '../../metakit/src/sqlLowering.ts',
    'lowered.push(normalized.success)',
    'lowered.push(each.success)',
  ),
  {
    name: 'H6: Relation.reduce keeps a -0.0 in its input and in its result',
    survives:
      'the reduction the test runs is a SUM, which starts at +0, so a -0.0 in its input never reaches its result',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: 'Option.isSome(rawValue)\n      ? Result.map(',
        replace: 'false &&\n    Option.isSome(rawValue)\n      ? Result.map(',
      },
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: "'-Infinity'::float8) + 0)`",
        replace: "'-Infinity'::float8))`",
      },
    ],
    tests,
  },
  edit(
    'H7: a tag write compares the tag column with an operand of another kind',
    '../../metakit/src/sqlStatements.ts',
    'if (Result.isFailure(checked)) return Result.fail(checked.failure)\n    parts.push(emitTagWrite(',
    'parts.push(emitTagWrite(',
  ),
  edit(
    'H7: an allowed tag skips the literal screen',
    '../../metakit/src/sqlStatements.ts',
    'const bound = literal(value)',
    "const bound = literal('x')",
  ),
  edit(
    'H8: a whole struct write takes a record field that has no column',
    '../../metakit/src/sqlStatements.ts',
    'const fieldsValid = checkWholeRecordFields(value, columns.value)',
    'const fieldsValid = Result.succeed(undefined)',
  ),
  edit(
    'H8: a write of an empty struct is lowered',
    '../../metakit/src/sqlStatements.ts',
    'astsAt(state.value, write.target).some(hasEmptyStruct)',
    'false',
  ),
]

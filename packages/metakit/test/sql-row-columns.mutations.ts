/** The one check of a row's columns taken apart, and each door that names columns without it. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/sql-row-columns.test.ts'],
})

export default [
  change(
    'a key of an open record is read as a column',
    'sqlPresence.ts',
    'if (open.has(above)) {',
    'if (false) {',
  ),
  change(
    'a place inside a struct that holds itself is read as a column',
    'sqlPresence.ts',
    'if (recursive.has(above)) {',
    'if (false) {',
  ),
  change(
    'whether a place of unknown kind holds no value is read off a column of its name',
    'sqlPresence.ts',
    'if (Option.isNone(node.ast)) {',
    'if (Option.isNone(node.ast)) return Result.succeed(node)\n  if (Option.isNone(node.ast)) {',
  ),
  change(
    'a struct is read as a column',
    'sqlPresence.ts',
    'if (structs.has(key)) {',
    'if (false) {',
  ),
  change(
    'only the column read is held to one place',
    'sqlPresence.ts',
    'return Result.isFailure(clash) ? clash : names(name, Path.format(segments))',
    'return Result.void',
  ),
  change(
    'a struct inside itself has a last column',
    'sqlPresence.ts',
    'endless: Option.fromUndefinedOr([...recursive][0]),',
    'endless: Option.none(),',
  ),
  change(
    'an expression`s rows are not known',
    'sqlPipeline.ts',
    'rowsOfTerm(node, rowPrefix.segments)',
    '[]',
  ),
  change(
    'a step`s rows are not known',
    'sqlPipeline.ts',
    'rowsOfSchema(transition.stateSchema)',
    '[]',
  ),
  change(
    'a check`s rows are not known',
    'sqlTextPipeline.ts',
    'rowsOfSchema(Option.some(schema))',
    '[]',
  ),
  change(
    'a library`s check does not know its rows',
    'sqlWriter.ts',
    'rowsOfSchema(Option.some(schema))',
    '[]',
  ),
  change(
    'a stored step`s rows are not known',
    'sqlTemplate.ts',
    'rowsOfSchema(transition.stateSchema)',
    '[]',
  ),
  change(
    'a stored expression`s rows are not known',
    'sqlTemplate.ts',
    'rowsOfTerm(prepared, rowPrefix.segments)',
    '[]',
  ),
  change(
    'an aggregate`s rows are not known',
    'aggregatesSql.ts',
    'rowsOfTerm(expr.node, [])',
    '[]',
  ),
  change(
    'a migration does not know the rows it reads',
    'sqlMigration.ts',
    'rowsOfSchema(Option.some(fromRebuilt))',
    '[]',
  ),
  change(
    'a migration names a column of the rows it leaves by the rows it reads',
    'sqlMigration.ts',
    '    into: rowsOfSchema(Option.some(toRebuilt)),\n',
    '',
  ),
  change(
    'related rows are not known',
    'sqlRenderer.ts',
    'rows: [{ at: [], ast: row }]',
    'rows: []',
  ),
  change(
    'readiness does not know the related rows',
    'graph/readiness.ts',
    '[{ at: [], ast: row.value }]',
    '[]',
  ),
  change(
    'readiness does not know the rows',
    'graph/readiness.ts',
    'rowsOfTerm(residual.node, rowPrefix.segments)',
    '[]',
  ),
]

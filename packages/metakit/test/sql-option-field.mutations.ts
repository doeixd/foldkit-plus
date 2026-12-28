const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/sql-option-field.test.ts'],
})

export default [
  edit(
    'WHERE reverses presence under negation',
    'sqlOperators',
    'one(read, ctx, inner => q`(${isNull(inner)})`)',
    'one(read, ctx, inner => q`(NOT (${isNull(inner)}))`)',
  ),
  edit(
    'SELECT reverses a null test in value position',
    'sqlOperators',
    'one(read, inner, value => q`(${isNull(value)})`)',
    'one(read, inner, value => q`(NOT (${isNull(value)}))`)',
  ),
  edit(
    'CHECK drops the root presence refinement',
    'sqlStatements',
    'for (const rule of schemaRules) {',
    'for (const rule of schemaRules) { if (rule.at.length === 0) continue',
  ),
  edit(
    'SELECT loses numeric absence when normalizing signed zero',
    'sqlBuilders',
    'mayBeNegativeZero(dialect, isAlwaysInteger(node)) ? q`(${sql} + 0)` : sql',
    'mayBeNegativeZero(dialect, isAlwaysInteger(node)) ? q`COALESCE(${sql}, 0)` : sql',
  ),
  edit(
    'SELECT invents a column for a whole flattened record',
    'sqlLowering',
    'return Option.exists(ast, holdsStruct)\n          ? unsupported(structRead(segments), current)',
    'return false\n          ? unsupported(structRead(segments), current)',
  ),
]

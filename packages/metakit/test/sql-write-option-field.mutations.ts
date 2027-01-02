const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/sql-write-option-field.test.ts'],
})

export default [
  edit(
    'SQL applies the same write again after its Option guard closes',
    'sqlTextPipeline',
    ' WHERE ${where}`',
    ' WHERE (${where}) OR TRUE`',
  ),
  edit(
    'SQL keeps a cleared Option in its column',
    'sqlTextPipeline',
    '`${name} = ${value}`',
    '`${name} = COALESCE(${value}, ${name})`',
  ),
  edit(
    'SQL drops zero while extracting a record literal field',
    'sqlStatements',
    'value: openedInTerm(readSegments(held, rest)),',
    'value: openedInTerm(readSegments(held, rest)) || null,',
  ),
  edit(
    'SQL accepts a different struct path as a whole self-copy',
    'sqlStatements',
    "path.bound === undefined && Path.format(path.segments) === Path.format(['state', ...target])",
    'path.bound === undefined',
  ),
]

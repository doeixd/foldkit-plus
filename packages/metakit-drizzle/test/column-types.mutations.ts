/** `pnpm mutate packages/metakit-drizzle/test/column-types.mutations.ts`. */
const change = (name: string, find: string, replace: string, file = 'sqlColumns') => ({
  name,
  edits: [{ file: `../../metakit/src/${file}.ts`, find, replace }],
  tests: ['packages/metakit-drizzle/test/column-types.test.ts'],
})

export default [
  change(
    'a declared type is not asked about',
    "if (family === undefined) return 'unknown'",
    "return 'unknown'",
  ),
  change('what the library reads is not asked about', 'type.gives !== givenAs[kind]', 'false'),
  change(
    'an integer is any number',
    "return isInteger(ast) ? 'integer' : 'number'",
    "return 'number'",
  ),
  change(
    'an array column is asked of the list',
    "type.kind === 'array' && SchemaAST",
    'false && SchemaAST',
  ),
  change('a varchar holds any text', 'most < longest(member)', 'false'),
  change(
    'a varchar holds no text it may cut, whatever its Schema bounds',
    'most < longest(member)',
    'most > 0',
  ),
  change('float(10) is double precision', "&& most < 25 ? 'real'", "&& false ? 'real'"),
  change('a negative scale rounds nothing', '/,\\s*-/.test(size)', 'false'),
  change(
    'a write is asked as a read is',
    "use === 'write' ? refused(each)",
    'false ? refused(each)',
  ),
  change(
    'a read is asked as a write is',
    "use === 'write' ? refused(each)",
    'true ? refused(each)',
  ),
  change(
    'a column a write names is not asked about',
    "column.read?.exact(segments, column.declared ?? [], 'write') ?? Result.void",
    'Result.void',
    'sqlRenderer',
  ),
  change(
    'a column a term reads is asked with no Schema',
    "read?.exact(segments, declared, 'read')",
    "read?.exact(segments, [], 'read')",
    'sqlRenderer',
  ),
]

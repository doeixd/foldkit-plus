/** `pnpm mutate packages/metakit-drizzle/test/column-types.mutations.ts`. */
const change = (name: string, find: string, replace: string, file = 'sqlColumns') => ({
  name,
  edits: [{ file: `../../metakit/src/${file}.ts`, find, replace }],
  tests: ['packages/metakit-drizzle/test/column-types.test.ts'],
})

export default [
  change(
    'a declared type is not asked about',
    'if (family === undefined) return undefined',
    'return undefined',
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
  change('a varchar holds any text', 'room < most', 'false'),
  change(
    'a varchar holds no text it may cut, whatever its Schema bounds',
    'room < most',
    'room > 0',
  ),
  change(
    'float(10) is double precision',
    "&& Number.parseInt(size, 10) < 25 ? 'real'",
    "&& false ? 'real'",
  ),
  change('a negative scale rounds nothing', '/,\\s*-/.test(size)', 'false'),
  change('a write is asked as a read is', "declared), ['write'])", "declared), ['read'])"),
  change(
    'a read is asked as a write is',
    ": ['read', 'compare', 'compute']",
    ": ['read', 'compare', 'compute', 'write']",
  ),
  change(
    'a term reads every column bare',
    'const as = readingOf(dialect, type, members)',
    'const as = Option.none<ColumnReading>()',
  ),
  change(
    'a date is read in the form of the session',
    'as: { text: isoDate }',
    "as: { text: 'text' }",
  ),
  change(
    'a timestamp is read in the form of the session',
    'as: { text: isoTimestamp }',
    "as: { text: 'text' }",
  ),
  change(
    'a timestamp with a precision and a zone is read as one with none',
    "declared.replace(/\\([^)]*\\)/, '')",
    "declared.split('(')[0]!",
  ),
  change('a column no cast repairs is cast', 'but?.read === undefined && ', ''),
  change('any precision compares as the numbers read', '(family.exactTo ?? 0)', 'Infinity'),
  change('no precision compares as the numbers read', '(family.exactTo ?? 0)', '-1'),
  change('sixteen digits are carried there and back', 'exactDigits = 15', 'exactDigits = 16'),
  change(
    'an array of an enum is an array of a type we do not know',
    "type.kind === 'array' ? type.of : type)",
    "type.kind === 'array' ? { ...type.of, kind: 'scalar' } : type)",
  ),
  change(
    'a list of dates is read as the text of the session',
    "type.kind === 'array' ? Option.none() : Option.some(as)",
    "Option.some(type.kind === 'array' ? { before: '', after: '::text[]' } : as)",
  ),
  change('a list is cast to one value', "type.kind === 'array' ? '[]' : ''", "''"),
  change(
    'an integer beside any number stays an integer',
    "kind: kind === 'integer' ? 'number' : kind",
    'kind',
  ),
  change(
    'a column a write names is not asked about',
    'column.read?.write(segments, column.declared ?? []) ?? Result.void',
    'Result.void',
    'sqlRenderer',
  ),
  change(
    'a column a term reads is asked with no Schema',
    'read?.read(segments, declared)',
    'read?.read(segments, [])',
    'sqlRenderer',
  ),
]

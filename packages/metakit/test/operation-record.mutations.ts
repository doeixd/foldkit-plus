const operationSchema = '../src/operationSchema.ts'
const foreignCallFile = '../src/ops/foreignCall.ts'
const tests = ['packages/metakit/test/operation-record.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'admittedStruct allows index signatures (Schema.Record)',
    operationSchema,
    '  ast.indexSignatures.length === 0 &&\n',
    '  true &&\n',
  ),
  edit(
    'recordAst admits untagged struct unions',
    operationSchema,
    '      const tag = tagLiteralOf(member)\n      if (tag === undefined || tags.has(tag)) return false',
    '      const tag = tagLiteralOf(member)\n      if (tag === undefined) continue\n      if (tags.has(tag)) return false',
  ),
  edit(
    'admittedField allows nested or nullable Option fields',
    operationSchema,
    '  if (abs.isNestedOption || abs.isNullableOption) return false',
    '  if (false && (abs.isNestedOption || abs.isNullableOption)) return false',
  ),
  edit(
    'admittedField allows transformed fields inside structs',
    operationSchema,
    '  if (encodingName(ast) !== undefined) return false\n  if (scalarOnly(ast) || recordAst(ast, seen)) return true',
    '  if (false && encodingName(ast) !== undefined) return false\n  if (scalarOnly(ast) || recordAst(ast, seen)) return true',
  ),
  edit(
    'validate rejects struct/union return Schemas',
    operationSchema,
    'if (valueKind(resultAst) === undefined && !recordAst(resultAst)) {',
    'if (valueKind(resultAst) === undefined) {',
  ),
  edit(
    'validate rejects struct/union argument Schemas',
    operationSchema,
    'if (!scalarOnly(ast) && !recordAst(ast)) unsupportedSchema(argument, id, label)',
    'if (!scalarOnly(ast)) unsupportedSchema(argument, id, label)',
  ),
  edit(
    'kindOfValue treats non-plain objects (arrays, Dates) as record objects',
    foreignCallFile,
    "        : isPlainObject(value)\n          ? 'object'",
    "        : typeof value === 'object' && value !== null\n          ? 'object'",
  ),
  edit(
    'a NUL inside a record an operation gives is not refused',
    foreignCallFile,
    'if (Node.holdsNul([read])) return Node.unportable(op.id)',
    '',
  ),
]

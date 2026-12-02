const operationSchema = '../src/operationSchema.ts'
const evalFile = '../src/ops/eval.ts'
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
    '      nonNull.every(member => SchemaAST.isObjects(member) && isTaggedStruct(member))',
    '      true',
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
    '  if (encodingName(ast) !== undefined) return false\n  if (scalarOnly(ast) || recordAst(ast)) return true',
    '  if (false && encodingName(ast) !== undefined) return false\n  if (scalarOnly(ast) || recordAst(ast)) return true',
  ),
  edit(
    'resultKind rejects struct/union return Schemas',
    operationSchema,
    "  if (recordAst(ast)) return 'object'",
    "  if (false && recordAst(ast)) return 'object'",
  ),
  edit(
    'scalarArgument rejects struct/union argument Schemas',
    operationSchema,
    'export const scalarArgument = (ast: SchemaAST.AST): boolean => scalarOnly(ast) || recordAst(ast)',
    'export const scalarArgument = (ast: SchemaAST.AST): boolean => scalarOnly(ast)',
  ),
  edit(
    'kindOfValue treats non-plain objects (arrays, Dates) as record objects',
    evalFile,
    "        : isPlainObject(value)\n          ? 'object'",
    "        : typeof value === 'object' && value !== null\n          ? 'object'",
  ),
]

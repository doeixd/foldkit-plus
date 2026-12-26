const operation = '../src/operation.ts'
const operationImplementations = '../src/operationImplementations.ts'
const operationSchema = '../src/operationSchema.ts'
const operationDefine = '../src/operationDefine.ts'
const operationSql = '../src/operationSql.ts'
const foreignCallFile = '../src/ops/foreignCall.ts'
const tests = ['packages/metakit/test/operation.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'define accepts a core prefix',
    operationDefine,
    'if (reserved !== undefined) {',
    'if (false && reserved !== undefined) {',
  ),
  edit(
    'define accepts version 0',
    operationDefine,
    'if (!Number.isSafeInteger(version) || version < 1) {',
    'if (false && (!Number.isSafeInteger(version) || version < 1)) {',
  ),
  edit(
    'validate accepts an encoded Schema',
    operationSchema,
    'if (encoded !== undefined) {',
    'if (false && encoded !== undefined) {',
  ),
  edit(
    'validate accepts an argument Schema of no admitted shape',
    operationSchema,
    'if (!scalarOnly(ast) && !recordAst(ast)) unsupportedSchema(argument, id, label)',
    '',
  ),
  edit(
    'validate accepts a result Schema of no admitted shape',
    operationSchema,
    "unsupportedSchema(result, id, 'result')",
    '',
  ),
  edit(
    'validate accepts an identity outside its first argument Schema',
    operationSchema,
    "admitted(first, value, 'the identity', id, 'first argument')",
    '',
  ),
  edit(
    'validate accepts an identity outside its result Schema',
    operationSchema,
    "if (side === 'both') admitted(checkResult, value, 'the identity', id, 'result')",
    '',
  ),
  edit(
    'validate accepts an absorbing result outside its result Schema',
    operationSchema,
    "admitted(checkResult, absorbed, 'the absorbing result', id, 'result')",
    '',
  ),
  edit(
    'validate gives back another value than the operation',
    operationSchema,
    '  return op\n}',
    '  return { ...op }\n}',
  ),
  edit(
    'Language.make does not validate its operations',
    '../src/language.ts',
    'operations.push(validate(op))',
    'operations.push(op)',
  ),
  edit(
    'Conformance.checkOperation does not validate the operation',
    '../src/operationChecks.ts',
    'const desc = validate(op).descriptor',
    'const desc = op.descriptor',
  ),
  edit(
    'a refused argument names no issue',
    foreignCallFile,
    "outside its Schema (${typeof error === 'string' ? error : error.detail})",
    'outside its Schema ()',
  ),
  edit(
    'a refused result names no issue',
    foreignCallFile,
    'outside its result Schema (${validation.failure})',
    'outside its result Schema ()',
  ),
  edit(
    'applyForeign skips argument Schema validation',
    foreignCallFile,
    'if (op.checkArgs !== undefined) {',
    'if (false && op.checkArgs !== undefined) {',
  ),
  edit(
    'applyForeign skips result Schema validation',
    foreignCallFile,
    'if (validation !== undefined && Result.isFailure(validation)) {',
    'if (false && validation !== undefined && Result.isFailure(validation)) {',
  ),
  edit(
    'implementations allows duplicate operation registrations',
    operationImplementations,
    'if (previous !== undefined) {',
    'if (false) {',
  ),
  edit(
    'lowerings allows duplicate operation registrations',
    operationSql,
    'if (previous !== undefined) {',
    'if (false) {',
  ),
  edit(
    'a custom operation argument must be of one scalar kind',
    operationSchema,
    'if (!scalarOnly(ast) && !recordAst(ast)) unsupportedSchema(argument, id, label)',
    'if (valueKind(ast) === undefined && !recordAst(ast)) unsupportedSchema(argument, id, label)',
  ),
]

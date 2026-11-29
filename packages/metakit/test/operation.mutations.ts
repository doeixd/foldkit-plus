const operation = '../src/operation.ts'
const operationImplementations = '../src/operationImplementations.ts'
const operationSchema = '../src/operationSchema.ts'
const operationDefine = '../src/operationDefine.ts'
const operationSql = '../src/operationSql.ts'
const evalFile = '../src/ops/eval.ts'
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
    'if (!Number.isSafeInteger(spec.version) || spec.version < 1) {',
    'if (false && (!Number.isSafeInteger(spec.version) || spec.version < 1)) {',
  ),
  edit(
    'define accepts an encoded Schema',
    operationSchema,
    'if (encoded !== undefined) {',
    'if (false && encoded !== undefined) {',
  ),
  edit(
    'define accepts an identity outside its Schema',
    operationDefine,
    "const { value, side } = claims.identity\n    if (side !== 'right' && firstArgCheck !== undefined && !firstArgCheck.is(value)) {",
    "const { value, side } = claims.identity\n    if (false && side !== 'right' && firstArgCheck !== undefined && !firstArgCheck.is(value)) {",
  ),
  edit(
    'applyForeign skips argument Schema validation',
    evalFile,
    'if (op.checkArgs !== undefined) {',
    'if (false && op.checkArgs !== undefined) {',
  ),
  edit(
    'applyForeign skips result Schema validation',
    evalFile,
    'if (op.checkResult !== undefined && !op.checkResult.is(result)) {',
    'if (false && op.checkResult !== undefined && !op.checkResult.is(result)) {',
  ),
  edit(
    'implementations allows duplicate operation registrations',
    operationImplementations,
    'if (entries.has(item.key)) {',
    'if (false && entries.has(item.key)) {',
  ),
  edit(
    'lowerings allows duplicate operation registrations',
    operationSql,
    'if (entries.has(item.key)) {',
    'if (false && entries.has(item.key)) {',
  ),
  {
    name: 'a custom operation argument must be of one scalar kind',
    edits: [
      {
        file: operationSchema,
        find: 'const scalarKindOf = ',
        replace: 'export const scalarKindOf = ',
      },
      {
        file: operationDefine,
        find: '  scalarArgument,\n',
        replace: '  scalarArgument,\n  scalarKindOf,\n',
      },
      {
        file: operationDefine,
        find: 'if (!scalarArgument(storedSchema(argument, id, label))) unsupportedSchema(argument, id, label)',
        replace:
          'if (scalarKindOf(storedSchema(argument, id, label)) === undefined) unsupportedSchema(argument, id, label)',
      },
    ],
    tests,
  },
]

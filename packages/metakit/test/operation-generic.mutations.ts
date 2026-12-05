const operationDefine = '../src/operationDefine.ts'
const operationImplementations = '../src/operationImplementations.ts'
const language = '../src/language.ts'
const tests = ['packages/metakit/test/operation-generic.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'an instantiation is made again at one Schema value',
    operationDefine,
    'if (instances.at !== undefined) return instances.at',
    '',
  ),
  edit(
    'instantiations are kept by arity alone, not by Schema',
    operationDefine,
    'let next = instances.next.get(schema)',
    'let next = instances.next.get(Schema.Unknown)',
  ),
  edit(
    'an instantiation is not recorded as its generic',
    operationDefine,
    'instantiations.set(op.descriptor, instantiate)',
    '',
  ),
  edit(
    'a definition with both forms is taken as generic',
    operationDefine,
    "if ('args' in spec || 'returns' in spec || 'claims' in spec) {",
    'if (false) {',
  ),
  edit(
    'a generic is not checked until it is instantiated',
    operationDefine,
    'const version = checkHead(spec.id, spec.version)\n  const { over } = spec',
    'const version = spec.version ?? 1\n  const { over } = spec',
  ),
  edit(
    'an inverse is stored as the operation',
    operationDefine,
    "inverse: invertible.inverse === 'self' ? 'self' : invertible.inverse.descriptor,",
    "inverse: invertible.inverse === 'self' ? 'self' : invertible.inverse,",
  ),
  edit(
    'any function binds under an empty name',
    operationImplementations,
    'if (head === undefined) {',
    'if (false) {',
  ),
  edit(
    'a language refuses two instantiations of one generic',
    language,
    'return a !== b && generic !== undefined && generic === genericOf(b.descriptor)',
    'return false',
  ),
  edit(
    'a language takes two operations of one id as one generic',
    language,
    'return a !== b && generic !== undefined && generic === genericOf(b.descriptor)',
    'return a !== b',
  ),
  edit(
    'compose merges instantiations whatever their Schemas',
    language,
    '(instantiationsOfOne(a, b) && Option.isNone(compare(describeOp(a), describeOp(b))))',
    'instantiationsOfOne(a, b)',
  ),
]

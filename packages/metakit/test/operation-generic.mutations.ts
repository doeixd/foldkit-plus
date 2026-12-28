const operationDefine = '../src/operationDefine.ts'
const operationImplementations = '../src/operationImplementations.ts'
const language = '../src/language.ts'
const artifactCalls = '../src/artifactCalls.ts'
const operationChecks = '../src/operationChecks.ts'
const obligations = '../src/operationChecksObligations.ts'
const registry = '../src/artifactRegistry.ts'
const decode = '../src/artifactDecode.ts'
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
  {
    name: 'instantiations are kept by arity alone, not by Schema',
    edits: [
      {
        file: operationDefine,
        find: 'for (const schema of schemas) {',
        replace: 'for (const schema of schemas.map(() => Schema.Unknown)) {',
      },
      {
        file: operationDefine,
        find: "import type { Schema } from 'effect'",
        replace: "import { Schema } from 'effect'",
      },
    ],
    tests,
  },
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
    "inverse: inverse === 'self' ? 'self' : claimed(inverse),",
    "inverse: inverse === 'self' ? 'self' : inverse,",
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
  edit(
    'an instantiation is named by id@version alone',
    artifactCalls,
    'if (genericOf(op) === undefined || op.args === undefined) return name',
    'return name',
  ),
  edit(
    'every operation is named with its signature',
    artifactCalls,
    'if (genericOf(op) === undefined || op.args === undefined) return name',
    'if (op.args === undefined) return name',
  ),
  edit(
    'a Schema with no interface is named by id@version alone',
    artifactCalls,
    'const known = unnamedInstantiations.get(op)',
    'const known = name',
  ),
  edit(
    'an unnamed instantiation is named afresh each time',
    artifactCalls,
    'unnamedInstantiations.set(op, local)',
    '',
  ),
  edit(
    'a discharge is named by id@version alone',
    operationChecks,
    'const owedAs = instantiationName(desc)',
    'const owedAs = name',
  ),
  edit(
    'obligations are collected by id@version',
    obligations,
    'const named = new Map([...ops].map(op => [instantiationName(op), op] as const))',
    'const named = new Map([...ops].map(op => [Node.foreignName(op), op] as const))',
  ),
  edit(
    'obligations are collected per descriptor',
    obligations,
    'const named = new Map([...ops].map(op => [instantiationName(op), op] as const))',
    'const named = new Map([...ops].map(op => [instantiationName(op) + String(Math.random()), op] as const))',
  ),
  edit(
    'the registry refuses a second instantiation',
    registry,
    'generic === undefined ||\n',
    'true ||\n',
  ),
  edit(
    'the registry takes another generic under one id',
    registry,
    '!existing.every(entry => genericOf(entry.op.descriptor) === generic)',
    'false',
  ),
  edit(
    'the registry keeps two instantiations of one signature',
    registry,
    'if (!sameSignature) existing.push({ op, calls })',
    'existing.push({ op, calls })',
  ),
  edit(
    'the registry resolves the first instantiation whatever the call holds',
    registry,
    'if (list.length === 1) return Option.some(list[0]!.op)',
    'if (list.length >= 1) return Option.some(list[0]!.op)',
  ),
  edit(
    'decoding resolves with no signature',
    decode,
    'Effect.flatMap(resolveForeign(id, version, calls), found =>',
    'Effect.flatMap(resolveForeign(id, version, undefined), found =>',
  ),
  edit(
    'an identity table takes an instantiation for its generic',
    operationImplementations,
    "if ('descriptor' in op && genericOf(op.descriptor) !== undefined) {",
    'if (false) {',
  ),
]

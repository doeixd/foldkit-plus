/**
 * `foldkit-agent/metakit`, broken in turn: `pnpm mutate packages/agent/test/metakit.mutations.ts`.
 */
const tools = '../src/metakit.ts'
const tests = ['packages/agent/test/metakit.test.ts']

const emptyInput = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/expose.ts', find, replace }],
  tests: ['packages/agent/test/emptyInput.test.ts'],
})

export default [
  {
    name: 'a guard that is Unknown hides the tool',
    edits: [
      {
        file: tools,
        find: '!Verdict.isFalse(\n        Transition.can',
        replace: 'Verdict.isTrue(\n        Transition.can',
      },
    ],
    tests,
  },
  {
    name: 'a guard that is False leaves the tool available',
    edits: [
      {
        file: tools,
        find: '!Verdict.isFalse(\n        Transition.can',
        replace: '!Verdict.isUnknown(\n        Transition.can',
      },
    ],
    tests,
  },
  {
    name: 'a tool with authorize shows the state through its availability',
    edits: [
      {
        file: tools,
        find: '...(declared.authorize === undefined ? { available } : {}),',
        replace: 'available,',
      },
    ],
    tests,
  },
  {
    name: 'a call is not checked against the guard',
    edits: [{ file: tools, find: 'allows(model, decoded) || refused', replace: 'true' }],
    tests,
  },
  {
    name: 'the JSON Schema gains no metakit constraints',
    edits: [{ file: tools, find: '        [refineInputJsonSchema]: refine,\n', replace: '' }],
    tests,
  },
  {
    name: 'expose ignores the refinement',
    edits: [
      {
        file: '../src/expose.ts',
        find: 'refine === undefined ? derived : refine(derived)',
        replace: 'derived',
      },
    ],
    tests,
  },
  {
    name: 'a lower bound keeps the looser value',
    edits: [
      {
        file: tools,
        find: 'tighter(derived[keyword], declared[keyword], Math.max)',
        replace: 'tighter(derived[keyword], declared[keyword], Math.min)',
      },
    ],
    tests,
  },
  {
    name: 'an upper bound keeps the looser value',
    edits: [
      {
        file: tools,
        find: 'tighter(derived[keyword], declared[keyword], Math.min)',
        replace: 'tighter(derived[keyword], declared[keyword], Math.max)',
      },
    ],
    tests,
  },
  {
    name: "metakit's bound always wins",
    edits: [
      {
        file: tools,
        find: "typeof declared === 'number' ? pick(derived, declared) : declared",
        replace: "typeof declared === 'number' ? declared : declared",
      },
    ],
    tests,
  },
  {
    name: 'excess properties are advertised as allowed',
    edits: [{ file: tools, find: 'additionalProperties: false,', replace: '' }],
    tests,
  },
  {
    name: 'the default name is the bare transition key',
    edits: [
      { file: tools, find: 'declared.name ?? defaultName(key)', replace: 'declared.name ?? key' },
    ],
    tests,
  },
  {
    name: 'authorize is dropped',
    edits: [{ file: tools, find: 'authorize: declared.authorize,', replace: '' }],
    tests,
  },
  emptyInput(
    'a suspended input is not opened',
    'takesNoFields(ast.thunk(), [...within, ast])',
    'false',
  ),
  emptyInput(
    'a union is not opened',
    'given.length > 0 && given.every(member => takesNoFields(member, [...within, ast]))',
    'false',
  ),
  emptyInput('one empty member makes a union empty', 'given.every(', 'given.some('),
  emptyInput(
    'what a default admits is a member like any other',
    '!SchemaAST.isUndefined(member)',
    'member !== undefined',
  ),
  emptyInput('a field is not counted', 'ast.propertySignatures.length === 0 &&', ''),
  emptyInput('a record is empty', '&&\n    ast.indexSignatures.length === 0', ''),
  emptyInput(
    'what is decoded to is asked',
    'SchemaAST.toEncoded(schema.ast)',
    'SchemaAST.toType(schema.ast)',
  ),
  emptyInput(
    'an object of a class is taken',
    '(prototype === Object.prototype || prototype === null) && Reflect',
    'prototype !== undefined && Reflect',
  ),
  emptyInput('a key is not refused', 'Reflect.ownKeys(value).length === 0', 'true'),
  emptyInput(
    'undefined is refused where the Schema takes it',
    'value === undefined || isEmptyObject(value)',
    'isEmptyObject(value)',
  ),
  emptyInput(
    'what is written back is asked',
    'encode: SchemaGetter.passthrough<unknown>(),',
    "encode: SchemaGetter.checkEffect<unknown>(value => Effect.succeed(isEmptyObject(value) ? undefined : 'x')),",
  ),
  emptyInput('a key under a symbol is not seen', 'Reflect.ownKeys(value)', 'Object.keys(value)'),
]

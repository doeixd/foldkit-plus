const declarationFile = '../src/keyDeclaration.ts'
const keyedFile = '../src/ops/arrKeyed.ts'
const listsFile = '../src/transitionLists.ts'
const tests = ['packages/metakit/test/arr-keyed.test.ts']

const edit = (name: string, find: string, replace: string, file = keyedFile) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'keyed: accepts non-struct element schema',
    "if (Option.isNone(Path.declaredFields(element))) {\n    throw new Error('[metakit] Arr.keyed: the row Schema must be a struct')\n  }",
    'void element',
  ),
  edit(
    'keyed: accepts a key that is no scalar',
    'if (\n    structured === undefined &&\n    !Option.exists(schemaOf(row.ast).field(key), read => scalarKey(read.ast))\n  ) {',
    'if (false) {',
  ),
  edit(
    'keyed: allows duplicate keys at decode',
    'return isScratch(keys) ? undefined : keys.detail',
    'return undefined',
  ),
  {
    // arr-keyed.test.ts fails to load under it (a list it builds at load holds an Option key), so
    // the reader agreement over every key kind holds it.
    ...edit(
      'keyed: skips normalizing readable Option keys',
      'scalarKey(readable(raw), keyRefusals)',
      'scalarKey(raw, keyRefusals)',
      '../src/keyedList.ts',
    ),
    tests: ['packages/metakit/test/key-kernel.test.ts'],
  },
  edit(
    'keyed: skips refusedForEquality screening for NaN and NUL keys',
    "text: (text: string) => (hasNul(text) ? unportable('keyed') : wellFormed(text)),\n  nan: () => unordered('keyed'),",
    'text: (text: string) => wellFormed(text),\n  nan: () => 0,',
    '../src/keyedList.ts',
  ),
  edit(
    'keyed: decodes to the array, not a Keyed list',
    'decode: SchemaGetter.transformEffect(fromRows),\n      encode: SchemaGetter.transform(held => held.toArray()),\n    }),\n  ) as unknown',
    'decode: SchemaGetter.transform(rows => rows),\n      encode: SchemaGetter.transform(held => held.toArray()),\n    }),\n  ) as unknown',
  ),
  edit(
    'declaredKeyOfAst: does not read a keyed declaration',
    'if (SchemaAST.isDeclaration(ast)) return keyedInfoOf(ast)',
    '',
    declarationFile,
  ),
  edit(
    'byKey: does not attach record schema via withRecordSchema',
    'return Option.isSome(structAst) ? withRecordSchema(expr, structFromAst(structAst.value)) : expr',
    'return expr',
  ),
  edit(
    'declaredKeyOfAst: does not unwrap Option',
    'const inner = optionInner(ast)\n  if (Option.isSome(inner)) return keyDeclarationOfAst(inner.value)',
    'void ast',
    declarationFile,
  ),
  edit(
    'declaredKeyOfAst: does not unwrap nullish union',
    'if (SchemaAST.isUnion(ast)) {\n    const present = ast.types.filter(\n      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),\n    )\n    return present.length === 1 ? keyDeclarationOfAst(present[0]!) : undefined\n  }',
    'if (SchemaAST.isUnion(ast)) return undefined',
    declarationFile,
  ),
  edit(
    'byKey: does not throw when list has no Arr.keyed key',
    "if (declared === undefined) {\n      throw new Error('[metakit] Arr.byKey: the list has no key declared with Arr.keyed')\n    }",
    'if (declared === undefined) return wrap(Node.Lit({ value: null }))',
  ),
  edit('byKey: allows opaque term in key value', 'rejectOpaque(valueNode)', 'void valueNode'),
  edit(
    'transitionLists: ignores declared key when options.key is omitted',
    "return declared ?? { field: 'id', structured: undefined }",
    "return { field: 'id', structured: undefined }",
    listsFile,
  ),
  edit(
    'transitionLists: allows overriding declared key with a different field',
    'if (declared !== undefined && (declared.structured !== undefined || declared.field !== given)) {',
    'if (false) {',
    listsFile,
  ),
]

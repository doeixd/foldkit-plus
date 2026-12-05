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
    'if (!Option.exists(schemaOf(row.ast).field(key), read => scalarKey(read.ast))) {',
    'if (false) {',
  ),
  edit(
    'keyed: allows duplicate keys at decode',
    'if (seen.has(held)) return `duplicate key ${String(held)} on field "${key}"`',
    '',
  ),
  edit(
    'keyed: skips normalizing readable Option keys',
    'const normalized = Node.textIdentity(Path.readable(raw) ?? null)',
    'const normalized = Node.textIdentity(raw ?? null)',
  ),
  edit(
    'keyed: skips refusedForEquality screening for NaN and NUL keys',
    "const refused = Node.refusedForEquality('arr.keyed', held)\n          if (refused !== undefined) return refused.detail",
    'void held',
  ),
  edit(
    'keyed: decodes to the array, not a Keyed list',
    'decode: SchemaGetter.transformEffect(fromRows),\n      encode: SchemaGetter.transform(held => held.toArray()),\n    }),\n  ) as unknown',
    'decode: SchemaGetter.transform(rows => rows),\n      encode: SchemaGetter.transform(held => held.toArray()),\n    }),\n  ) as unknown',
  ),
  edit(
    'declaredKeyOfAst: does not read a keyed declaration',
    'if (SchemaAST.isDeclaration(ast)) return fieldOf(ast.annotations?.[KEYED_ANNOTATION_KEY])',
    '',
  ),
  edit(
    'byKey: does not attach record schema via withRecordSchema',
    'return Option.isSome(structAst) ? withRecordSchema(expr, structFromAst(structAst.value)) : expr',
    'return expr',
  ),
  edit(
    'declaredKeyOfAst: does not unwrap Option',
    'const inner = Path.optionInner(ast)\n  if (Option.isSome(inner)) return declaredKeyOfAst(inner.value)',
    'void ast',
  ),
  edit(
    'declaredKeyOfAst: does not unwrap nullish union',
    'if (SchemaAST.isUnion(ast)) {\n    const present = ast.types.filter(\n      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),\n    )\n    return present.length === 1 ? declaredKeyOfAst(present[0]!) : Option.none()\n  }',
    'if (SchemaAST.isUnion(ast)) return Option.none()',
  ),
  edit(
    'byKey: does not throw when list has no Arr.keyed key',
    "if (Option.isNone(declared)) {\n      throw new Error('[metakit] Arr.byKey: the list has no key declared with Arr.keyed')\n    }",
    'if (Option.isNone(declared)) return wrap(Node.Lit({ value: null }))',
  ),
  edit('byKey: allows opaque term in key value', 'rejectOpaque(valueNode)', 'void valueNode'),
  edit(
    'transitionLists: ignores declared key when options.key is omitted',
    "if (options?.key === undefined) {\n    return Option.getOrElse(declared, () => 'id')\n  }",
    "if (options?.key === undefined) {\n    return 'id'\n  }",
    listsFile,
  ),
  edit(
    'transitionLists: allows overriding declared key with a different field',
    'if (Option.isSome(declared) && declared.value !== given) {',
    'if (false && Option.isSome(declared) && declared.value !== given) {',
    listsFile,
  ),
]

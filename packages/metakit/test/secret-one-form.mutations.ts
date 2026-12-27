/** `pnpm mutate packages/metakit/test/secret-one-form.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/secret-one-form.test.ts'],
})

export default [
  each(
    'the marker in a command is a secret',
    'historyWitness',
    'return held === null || isEffectRedacted(held)',
    `return held === null || isEffectRedacted(held) || JSON.stringify(held) === '{"_id":"metakit/Redacted"}'`,
  ),
  each(
    'the exported marker in a write is a secret',
    'historyEntryEncode',
    'const runtime = plan !== undefined ? holdInterp(decoded, plan) : decoded',
    'const runtime = JSON.stringify(decoded) === \'{"_id":"metakit/Redacted"}\' ? SECRET_STAND_IN : plan !== undefined ? holdInterp(decoded, plan) : decoded',
  ),
  each(
    'a step that writes a secret records its other writes unescaped',
    'historyRecord',
    'value: prepareObserved(withoutContent(next.value), {',
    'value: ((given: unknown, _: unknown) => given)(withoutContent(next.value), {',
  ),
  each(
    'a recorded write keeps the content of its secret',
    'historyEntryEncode',
    'if (isEffectRedacted(value)) return SECRET_STAND_IN',
    'if (isEffectRedacted(value)) return value',
  ),
  each(
    'an _id is read again to say whether it is escaped',
    'historyEscape',
    "if (key === '_id' && isMetakitId(held)) isEnvelope = true",
    "if (key === '_id' && isMetakitId(value[key])) isEnvelope = true",
  ),
  each(
    'a written secret is read back as a key left out',
    'historyHidden',
    "read === 'stand-in' ? SchemaGetter.transform(() => SECRET_STAND_IN) : SchemaGetter.omit(),",
    '(void read, SchemaGetter.omit()),',
  ),
  each(
    'a written secret in a union is declared as any other',
    'historyRedact',
    'return SchemaAST.isUnion(ast) && Option.isNone(isNullOrRedacted(ast))',
    'return false',
  ),
  each(
    'a written secret under a Suspend is declared as any other',
    'historyRedact',
    'if (SchemaAST.isSuspend(ast)) return asWritten(ast.thunk(), seen)',
    '',
  ),
  each(
    'a write is not asked whether it can be read back',
    'historyHidden',
    'if (holdsPart(wire, isSecret)) {',
    'if (!standIns && holdsPart(wire, isSecret)) {',
  ),
  each(
    'a secret no Schema declares is written as the marker',
    'historyEscape',
    "if (isEffectRedacted(value)) throw new Error('a secret no Schema declares cannot be written')",
    'if (isEffectRedacted(value)) return REDACTED_MARKER',
  ),
  each(
    'a record under symbols is taken',
    'historyRedact',
    'if (takesSymbols(sig.parameter)) return symbolKey(place)',
    '',
  ),
  each(
    'a field under a symbol is taken',
    'historyRedact',
    "if (typeof prop.name === 'symbol') return symbolKey(place)",
    '',
  ),
  each(
    'a value under a symbol is left out of a snapshot',
    'historyBudget',
    "if (hasSymbolKey(value)) throw new Error('a symbol key is not allowed')",
    '',
  ),
  each(
    'a value under a symbol is left out of a raw command',
    'historyEscape',
    "if (hasSymbolKey(value)) throw new Error('a symbol key cannot be wire-encoded')",
    '',
  ),
  each(
    'a symbol is the text of its name',
    'heldParts',
    'map((key): Part => [key, Reflect.get(value, key)])',
    'map((key): Part => [String(key), Reflect.get(value, key)])',
  ),
  each(
    'an unknown envelope is named',
    'historyEscape',
    "envelope('unknown metakit envelope')",
    'envelope(`unknown metakit envelope "${id}"`)',
  ),
  each(
    'a write place is shown whole',
    'historyEntryDecode',
    "shownPath(stateAst, w.path).join('.')",
    "(void shownPath, w.path.join('.'))",
  ),
  each(
    'the key of a map is not looked into',
    'historyRedact',
    'if (Result.isFailure(key)) return key',
    'void key',
  ),
]

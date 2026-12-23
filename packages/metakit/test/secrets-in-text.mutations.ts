/** `pnpm mutate packages/metakit/test/secrets-in-text.mutations.ts`. */
const each = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'secrets-in-text',
) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})
const guard = 'secrets-in-text-guard'

export default [
  each(
    'a node below the root is written by its own encoding',
    'historyRedact',
    'const ast = SchemaAST.toType(given)',
    'const ast = given',
  ),
  each(
    'a codec is not asked what it wrote',
    'historyHidden',
    'if (Option.isSome(misplaced)) {',
    'if (false && Option.isSome(misplaced)) {',
    guard,
  ),
  each(
    'a secret in the clear is let through',
    'historySecretsWritten',
    'return isEffectRedacted(value) && isHidden(wire) ? Option.none() : Option.some([])',
    'return Option.none()',
  ),
  each(
    'data where a secret is hidden is let through',
    'historySecretsWritten',
    'if (isEffectRedacted(value) || isHidden(wire)) {',
    'if (isEffectRedacted(value)) {',
  ),
  each(
    'an Option is not looked into',
    'historySecretsWritten',
    "onSome: held => [['value', held] as const],",
    'onSome: () => [],',
  ),
  each(
    'a keyed list is not looked into',
    'historySecretsWritten',
    'if (isHeldList(value)) return listed(value.toArray())',
    'if (isHeldList(value)) return []',
  ),
  each(
    'a map is held to its text in the order it was built',
    'historySecretsWritten',
    'const oneByOne = !Array.isArray(value) && !(value instanceof Map) && !isHeldList(value)',
    'const oneByOne = true',
  ),
  each(
    'a value that holds itself is searched for ever',
    'historySecretsWritten',
    'if (within.has(value)) return Option.none()',
    '',
  ),
  each(
    'the place is lost where a history is refused',
    'historyEntryEncode',
    'new HistoryEncodeError(refused(why))',
    "new HistoryEncodeError(refused('value does not match schema'))",
    guard,
  ),
  each(
    'a key that is data is told',
    'historySecretsWritten',
    "return declared ? key : '*'",
    'return key',
  ),
]

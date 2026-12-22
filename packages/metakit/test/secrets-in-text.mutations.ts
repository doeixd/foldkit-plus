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
    'historyRedact',
    'hidingSecrets(Schema.toCodecJson(Schema.make<Schema.Codec<unknown>>(rewritten)))',
    '(void hidingSecrets, Schema.toCodecJson(Schema.make<Schema.Codec<unknown>>(rewritten)))',
    guard,
  ),
  each(
    'a secret in the clear is let through',
    'historySecretsWritten',
    'isRedactedMarker(written) ? Option.none() : Option.some([])',
    'isRedactedMarker(written) || true ? Option.none() : Option.some([])',
  ),
  each(
    'an Option is not looked into',
    'historySecretsWritten',
    "onSome: held => [['value', held, at('value')] as const],",
    'onSome: () => [],',
  ),
  each(
    'a keyed list is not looked into',
    'historySecretsWritten',
    'if (isHeldList(value)) return listed(value.toArray())',
    'if (isHeldList(value)) return []',
  ),
  each(
    'a map and a set are not looked into',
    'historySecretsWritten',
    'if (value instanceof Map || value instanceof Set) return listed([...value])',
    '',
  ),
  each(
    'a value that holds itself is searched for ever',
    'historySecretsWritten',
    'if (searched.has(part)) return Option.none()',
    '',
  ),
  each(
    'the place is lost where the text is escaped',
    'historyValueCodec',
    "Option.getOrElse(notHiddenIn(error), () => 'value does not match schema')",
    "(void error, void notHiddenIn, void Option, 'value does not match schema')",
    guard,
  ),
  each(
    'the place is lost where a history is refused',
    'historyEntryEncode',
    'Option.getOrElse(notHiddenIn(error), () => otherwise)',
    '(void error, void notHiddenIn, otherwise)',
    guard,
  ),
]

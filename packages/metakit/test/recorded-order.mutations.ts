/** `pnpm mutate packages/metakit/test/recorded-order.mutations.ts`. */
const tests = ['packages/metakit/test/recorded-order.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  each(
    'members are written in the order they were added',
    'historyOrder.ts',
    'texts.sort((a, b) => byCodePoint(a.text, b.text))',
    'void byCodePoint',
  ),
  each(
    'text goes by code unit',
    'historyOrder.ts',
    'byCodePoint(a.text, b.text)',
    '(void byCodePoint, a.text < b.text ? -1 : a.text > b.text ? 1 : 0)',
  ),
  each(
    'a member goes by its text before it is escaped',
    'historyOrder.ts',
    'canonical(escapeWireValue(item) as Hashable)',
    '(void escapeWireValue, canonical(item as Hashable))',
  ),
  each(
    'a map keeps its order',
    'historyOrder.ts',
    '!isSet && Option.isNone(mapOf(ast))',
    '(void Option, void mapOf, !isSet)',
  ),
  each(
    'a journal asks whether the texts are one',
    'journalSame.ts',
    'return Option.fromUndefinedOr(\n',
    'return JSON.stringify(a, (_, held: unknown) => (held instanceof Set ? [...held].sort() : held)) === JSON.stringify(b, (_, held: unknown) => (held instanceof Set ? [...held].sort() : held)) ? Option.none() : Option.fromUndefinedOr(\n',
  ),
]
